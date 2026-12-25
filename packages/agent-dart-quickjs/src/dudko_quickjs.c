// The native half of dudko_agent_quickjs: one QuickJS runtime per run, with everything the guest
// may reach from JavaScript implemented HERE, in C - never as a call back into Dart.
//
// Why: the run's isolate can be killed at any moment (a stop, the hard kill at the limit). A Dart
// callback entered from native code after `Isolate.kill` aborts the whole process ("Cannot invoke
// native callback while unwind error propagates"), so the guest's console, timers, file calls and
// module loading are served by this file: they record what the guest asked for (output into a
// bounded buffer, timers and file calls into queues) and Dart reads it when the native call has
// returned. Native code never re-enters Dart.
//
// What the guest has: the language and its built-ins (QuickJS's own context) and the six host
// functions below. Nothing of quickjs-libc (std / os: files, processes, sockets, timers) is
// compiled into this library at all.
//
// The limits: JS_SetMemoryLimit (QuickJS's accounting uses the allocator's real block sizes on
// every platform this builds for), JS_SetMaxStackSize, and an interrupt handler that stops the
// guest at a deadline Dart sets before each entry. Atomics.wait never blocks (JS_SetCanBlock).

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#include <windows.h>
#define QJSF_EXPORT __declspec(dllexport)
#else
#include <time.h>
#define QJSF_EXPORT __attribute__((visibility("default")))
#endif

#include "quickjs.h"
#include "cutils.h"

// ── Clock ─────────────────────────────────────────────────────────────────────────────────────

static int64_t now_ns(void) {
#ifdef _WIN32
  static LARGE_INTEGER freq;
  LARGE_INTEGER c;
  if (freq.QuadPart == 0) QueryPerformanceFrequency(&freq);
  QueryPerformanceCounter(&c);
  return (int64_t)((double)c.QuadPart * 1e9 / (double)freq.QuadPart);
#else
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (int64_t)t.tv_sec * 1000000000 + t.tv_nsec;
#endif
}

// ── State ─────────────────────────────────────────────────────────────────────────────────────

typedef struct {
  char *path;
  char *source;     // what require() / compile gets (the file as it is)
  size_t source_len;
  char *es_source;  // what `import` gets (a .json file wrapped as a module)
  size_t es_len;
} Module;

typedef struct {
  int32_t id;
  char *op;
  char *args;
  size_t args_len;
  JSValue resolve;
  JSValue reject;
  size_t held;    // bytes of op and args counted against the memory limit
  int delivered;  // handed to Dart by qjsf_next_call
} Call;

typedef struct {
  int32_t kind;  // 1 = set, 2 = clear
  double id;
  double ms;
} TimerEvent;

typedef struct Handle {
  JSRuntime *rt;
  JSContext *ctx;
  // The values Dart holds, by index. A slot is free when used[i] == 0.
  JSValue *vals;
  uint8_t *used;
  int32_t cap;
  // The deadline of the current entry (monotonic ns) and the stop switch.
  int64_t deadline;
  volatile int32_t stop;
  int32_t interrupted;
  int32_t depth;
  // Output: what console.* printed, bounded by max_out characters (code points).
  char *out;
  size_t out_len;
  size_t out_cap;
  int64_t out_chars;
  int64_t max_out;
  int32_t truncated;
  // Timers the guest asked for, as events for Dart (tev_head: the next one to hand over), and
  // the ids that are armed.
  TimerEvent *tev;
  int32_t tev_head, tev_len, tev_cap;
  double *armed;
  int32_t armed_len, armed_cap;
  int32_t max_timers;
  // File calls.
  char **ops;
  int32_t ops_len;
  Call *calls;
  int32_t calls_len, calls_cap;
  int32_t host_calls;
  int32_t max_host_calls;
  int32_t next_call;
  // Modules.
  int32_t has_modules;
  Module *mods;
  int32_t mods_len, mods_cap;
  // The allocator's own count and limit (see `count_malloc`), and whether it refused a block.
  size_t mem_used;
  size_t mem_limit;
  int32_t oom;
  // A string handed back to Dart (qjsf_to_string, qjsf_next_call): valid until the next such call.
  char *text;
  size_t text_cap;
} Handle;

static volatile int64_t live_runtimes = 0;

static int64_t live_add(int64_t d) {
#ifdef _WIN32
  return InterlockedExchangeAdd64((volatile LONG64 *)&live_runtimes, d) + d;
#else
  return __atomic_add_fetch(&live_runtimes, d, __ATOMIC_SEQ_CST);
#endif
}

static char *dup_n(const char *s, size_t n) {
  char *p = malloc(n + 1);
  if (!p) return NULL;
  memcpy(p, s, n);
  p[n] = 0;
  return p;
}

static int32_t put(Handle *h, JSValue v) {
  for (int32_t i = 0; i < h->cap; i++) {
    if (!h->used[i]) {
      h->vals[i] = v;
      h->used[i] = 1;
      return i;
    }
  }
  int32_t cap = h->cap ? h->cap * 2 : 64;
  JSValue *vals = realloc(h->vals, sizeof(JSValue) * cap);
  if (!vals) {
    JS_FreeValue(h->ctx, v);
    return -1;
  }
  h->vals = vals;
  uint8_t *used = realloc(h->used, cap);
  if (!used) {
    JS_FreeValue(h->ctx, v);
    return -1;
  }
  h->used = used;
  memset(h->used + h->cap, 0, cap - h->cap);
  int32_t i = h->cap;
  h->cap = cap;
  h->vals[i] = v;
  h->used[i] = 1;
  return i;
}

static JSValue get(Handle *h, int32_t id) {
  if (id < 0 || id >= h->cap || !h->used[id]) return JS_UNDEFINED;
  return h->vals[id];
}

// Keep the native stack's top where Dart entered: an isolate is not pinned to one OS thread, so
// the top recorded at creation may belong to another thread by the next entry.
static void enter(Handle *h) {
  if (h->depth++ == 0) JS_UpdateStackTop(h->rt);
}
static void leave(Handle *h) { h->depth--; }

static int interrupt_handler(JSContext *ctx, void *opaque) {
  Handle *h = opaque;
  (void)ctx;
  if (h->stop || now_ns() > h->deadline) {
    h->interrupted = 1;
    return 1;
  }
  return 0;
}


// ── The allocator ─────────────────────────────────────────────────────────────────────────────
// QuickJS's own limit (JS_SetMemoryLimit) bounds what it accounts for. Under it, the runtime's
// allocator counts every block by its real size (plus a header) against the same limit and
// refuses past it - stricter than QuickJS's count, so it is the one that refuses first and says
// so (`oom`): the guest's "out of memory" is then reported as the run's memory limit, even when
// QuickJS could not allocate the error object any more.

#define BLOCK_OVERHEAD 16

static size_t block_size(const void *p, size_t asked) {
  size_t n = js__malloc_usable_size(p);
  return (n ? n : asked) + BLOCK_OVERHEAD;
}

static int over(Handle *h, size_t more) {
  if (h->mem_used + more > h->mem_limit) {
    h->oom = 1;
    return 1;
  }
  return 0;
}

static void *count_calloc(void *opaque, size_t count, size_t size) {
  Handle *h = opaque;
  if (size && count > SIZE_MAX / size) return NULL;
  if (over(h, count * size + BLOCK_OVERHEAD)) return NULL;
  void *p = calloc(count, size);
  if (p) h->mem_used += block_size(p, count * size);
  return p;
}

static void *count_malloc(void *opaque, size_t size) {
  Handle *h = opaque;
  if (over(h, size + BLOCK_OVERHEAD)) return NULL;
  void *p = malloc(size);
  if (p) h->mem_used += block_size(p, size);
  return p;
}

static void count_free(void *opaque, void *ptr) {
  Handle *h = opaque;
  if (!ptr) return;
  size_t n = block_size(ptr, 0);
  h->mem_used = h->mem_used > n ? h->mem_used - n : 0;
  free(ptr);
}

static void *count_realloc(void *opaque, void *ptr, size_t size) {
  Handle *h = opaque;
  if (!ptr) return size ? count_malloc(opaque, size) : NULL;
  if (!size) {
    count_free(opaque, ptr);
    return NULL;
  }
  size_t old = block_size(ptr, 0);
  if (size + BLOCK_OVERHEAD > old && over(h, size + BLOCK_OVERHEAD - old)) return NULL;
  void *p = realloc(ptr, size);
  if (!p) return NULL;
  h->mem_used = h->mem_used > old ? h->mem_used - old : 0;
  h->mem_used += block_size(p, size);
  return p;
}

static size_t count_usable(const void *ptr) { return js__malloc_usable_size(ptr); }

static const JSMallocFunctions counting_malloc = {
    count_calloc, count_malloc, count_free, count_realloc, count_usable,
};

// ── Text helpers ──────────────────────────────────────────────────────────────────────────────

// Characters (code points) in UTF-8 text.
static int64_t chars_of(const char *s, size_t n) {
  int64_t c = 0;
  for (size_t i = 0; i < n; i++) {
    if (((unsigned char)s[i] & 0xC0) != 0x80) c++;
  }
  return c;
}

// The byte length of the first `max` characters of s.
static size_t bytes_of_chars(const char *s, size_t n, int64_t max) {
  int64_t c = 0;
  for (size_t i = 0; i < n; i++) {
    if (((unsigned char)s[i] & 0xC0) != 0x80) {
      if (c == max) return i;
      c++;
    }
  }
  return n;
}

static int out_append(Handle *h, const char *s, size_t n) {
  if (h->out_len + n + 1 > h->out_cap) {
    size_t cap = h->out_cap ? h->out_cap : 1024;
    while (cap < h->out_len + n + 1) cap *= 2;
    char *p = realloc(h->out, cap);
    if (!p) return -1;
    h->out = p;
    h->out_cap = cap;
  }
  memcpy(h->out + h->out_len, s, n);
  h->out_len += n;
  h->out[h->out_len] = 0;
  return 0;
}

static const char *set_text(Handle *h, const char *s, size_t n) {
  if (n + 1 > h->text_cap) {
    char *p = realloc(h->text, n + 1);
    if (!p) return NULL;
    h->text = p;
    h->text_cap = n + 1;
  }
  memcpy(h->text, s, n);
  h->text[n] = 0;
  return h->text;
}

// ── The module resolver (the Dart core's `resolveModulePath`, sentence for sentence) ──────────

static int ends_with_ci(const char *s, size_t n, const char *suffix) {
  size_t m = strlen(suffix);
  if (n < m) return 0;
  for (size_t i = 0; i < m; i++) {
    char c = s[n - m + i];
    if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
    if (c != suffix[i]) return 0;
  }
  return 1;
}

// A JS error with a message that quotes `subject` clipped to 200 characters.
static void throw_cannot_load(JSContext *ctx, const char *subject, size_t n, const char *tail) {
  size_t b = bytes_of_chars(subject, n, 200);
  JS_ThrowPlainError(ctx, "Cannot load \"%.*s\": %s", (int)b, subject, tail);
}

// Resolve `spec` against `base`. Returns a malloc'd absolute path, or NULL with a JS error thrown.
static char *resolve_path(JSContext *ctx, const char *base, const char *spec, size_t spec_len) {
  int ok_prefix = (spec_len >= 1 && spec[0] == '/') ||
                  (spec_len >= 2 && spec[0] == '.' && spec[1] == '/') ||
                  (spec_len >= 3 && spec[0] == '.' && spec[1] == '.' && spec[2] == '/');
  int bad = 0;
  for (size_t i = 0; i < spec_len; i++) {
    if (spec[i] == '\\' || spec[i] == 0) bad = 1;
  }
  if (!ok_prefix || bad) {
    throw_cannot_load(ctx, spec, spec_len,
                      "the sandbox has no packages and no Node or browser modules - only "
                      "workspace files by path (\"./lib.js\")");
    return NULL;
  }
  size_t base_len = strlen(base);
  // Segments, as [start, len) into a buffer that holds the base's directory and the spec.
  size_t cap = base_len + spec_len + 2;
  // The working memory grows with the specifier, so it has to fit what the run has left.
  if (over(JS_GetContextOpaque(ctx),
           cap + (cap + 1) * (sizeof(char *) + sizeof(size_t)))) {
    JS_ThrowOutOfMemory(ctx);
    return NULL;
  }
  char *buf = malloc(cap);
  const char **seg = malloc(sizeof(char *) * (cap + 1));
  size_t *seg_len = malloc(sizeof(size_t) * (cap + 1));
  if (!buf || !seg || !seg_len) {
    free(buf);
    free(seg);
    free(seg_len);
    JS_ThrowOutOfMemory(ctx);
    return NULL;
  }
  size_t nseg = 0;
  memcpy(buf, base, base_len);
  memcpy(buf + base_len + 1, spec, spec_len);
  buf[base_len] = 0;
  buf[base_len + 1 + spec_len] = 0;
  if (spec[0] != '/') {
    // dirname(base): up to the last '/', or '/' itself.
    size_t dir = 0;
    for (size_t i = 0; i < base_len; i++) {
      if (base[i] == '/') dir = i;
    }
    size_t i = 0;
    while (i < dir) {
      while (i < dir && buf[i] == '/') i++;
      size_t s = i;
      while (i < dir && buf[i] != '/') i++;
      if (i > s) {
        seg[nseg] = buf + s;
        seg_len[nseg++] = i - s;
      }
    }
  }
  const char *sp = buf + base_len + 1;
  size_t i = 0;
  while (i <= spec_len) {
    size_t s = i;
    while (i < spec_len && sp[i] != '/') i++;
    size_t n = i - s;
    i++;
    if (n == 0 || (n == 1 && sp[s] == '.')) continue;
    if (n == 2 && sp[s] == '.' && sp[s + 1] == '.') {
      if (nseg == 0) {
        throw_cannot_load(ctx, spec, spec_len, "the path leaves the workspace");
        free(buf);
        free(seg);
        free(seg_len);
        return NULL;
      }
      nseg--;
      continue;
    }
    seg[nseg] = sp + s;
    seg_len[nseg++] = n;
  }
  size_t total = 1;
  for (size_t k = 0; k < nseg; k++) total += seg_len[k] + 1;
  char *path = malloc(total + 1);
  if (!path) {
    free(buf);
    free(seg);
    free(seg_len);
    JS_ThrowOutOfMemory(ctx);
    return NULL;
  }
  size_t p = 0;
  path[p++] = '/';
  for (size_t k = 0; k < nseg; k++) {
    if (k) path[p++] = '/';
    memcpy(path + p, seg[k], seg_len[k]);
    p += seg_len[k];
  }
  path[p] = 0;
  free(buf);
  free(seg);
  free(seg_len);
  if (!ends_with_ci(path, p, ".js") && !ends_with_ci(path, p, ".mjs") &&
      !ends_with_ci(path, p, ".json")) {
    throw_cannot_load(ctx, path, p, "only .js, .mjs, .json files can be imported");
    free(path);
    return NULL;
  }
  return path;
}

static Module *find_module(Handle *h, const char *path) {
  if (!h->has_modules) {
    throw_cannot_load(h->ctx, path, strlen(path), "this sandbox has no files");
    return NULL;
  }
  for (int32_t i = 0; i < h->mods_len; i++) {
    if (strcmp(h->mods[i].path, path) == 0) return &h->mods[i];
  }
  throw_cannot_load(h->ctx, path, strlen(path),
                    "no such file in the workspace (a module must exist before the run and be "
                    "named by a literal path)");
  return NULL;
}

static char *module_normalize(JSContext *ctx, const char *base, const char *name, void *opaque) {
  (void)opaque;
  char *path = resolve_path(ctx, base, name, strlen(name));
  if (!path) return NULL;
  char *out = js_strdup(ctx, path);
  free(path);
  return out;
}

static JSModuleDef *module_loader(JSContext *ctx, const char *name, void *opaque) {
  Handle *h = opaque;
  Module *m = find_module(h, name);
  if (!m) return NULL;
  JSValue fn = JS_Eval(ctx, m->es_source, m->es_len, name,
                       JS_EVAL_TYPE_MODULE | JS_EVAL_FLAG_COMPILE_ONLY);
  if (JS_IsException(fn)) return NULL;
  JSModuleDef *def = JS_VALUE_GET_PTR(fn);
  JS_FreeValue(ctx, fn);
  return def;
}

// ── The host functions the bootstrap is given ─────────────────────────────────────────────────

enum { HOST_LOG, HOST_TIMER, HOST_CLEAR, HOST_CALL, HOST_RESOLVE, HOST_COMPILE };

static int armed_index(Handle *h, double id) {
  for (int32_t i = 0; i < h->armed_len; i++) {
    if (h->armed[i] == id) return i;
  }
  return -1;
}

// The queue never holds more than two events an armed timer, whatever the guest does between two
// entries: one "set" waits per timer at most, and a "clear" that finds its "set" still waiting
// takes it back (Dart never heard of that timer).
static int32_t waiting_set(const Handle *h, double id) {
  for (int32_t i = h->tev_len - 1; i >= h->tev_head; i--) {
    if (h->tev[i].id == id && h->tev[i].kind == 1) return i;
  }
  return -1;
}

static int push_timer_event(Handle *h, int32_t kind, double id, double ms) {
  if (h->tev_len == h->tev_cap) {
    int32_t cap = h->tev_cap ? h->tev_cap * 2 : 16;
    TimerEvent *p = realloc(h->tev, sizeof(TimerEvent) * cap);
    if (!p) return -1;
    h->tev = p;
    h->tev_cap = cap;
  }
  h->tev[h->tev_len++] = (TimerEvent){kind, id, ms};
  return 0;
}

static JSValue host_fn(JSContext *ctx, JSValueConst this_val, int argc, JSValueConst *argv,
                       int magic) {
  Handle *h = JS_GetContextOpaque(ctx);
  (void)this_val;
  switch (magic) {
    case HOST_LOG: {
      if (h->out_chars >= h->max_out) {
        h->truncated = 1;
        return JS_UNDEFINED;
      }
      size_t ll = 0, tl = 0;
      const char *level = argc > 0 ? JS_ToCStringLen(ctx, &ll, argv[0]) : NULL;
      const char *text = argc > 1 ? JS_ToCStringLen(ctx, &tl, argv[1]) : NULL;
      if (!level || !text) {
        JS_FreeCString(ctx, level);
        JS_FreeCString(ctx, text);
        return JS_EXCEPTION;
      }
      // `[level] text\n`, cut to what is left of max_out.
      size_t n = (ll ? ll + 3 : 0) + tl + 1;
      char *line = malloc(n + 1);
      if (!line) {
        JS_FreeCString(ctx, level);
        JS_FreeCString(ctx, text);
        return JS_ThrowOutOfMemory(ctx);
      }
      size_t p = 0;
      if (ll) {
        line[p++] = '[';
        memcpy(line + p, level, ll);
        p += ll;
        line[p++] = ']';
        line[p++] = ' ';
      }
      memcpy(line + p, text, tl);
      p += tl;
      line[p++] = '\n';
      JS_FreeCString(ctx, level);
      JS_FreeCString(ctx, text);
      int64_t c = chars_of(line, p);
      if (h->out_chars + c > h->max_out) {
        p = bytes_of_chars(line, p, h->max_out - h->out_chars);
        c = h->max_out - h->out_chars;
        h->truncated = 1;
      }
      int r = out_append(h, line, p);
      free(line);
      if (r) return JS_ThrowOutOfMemory(ctx);
      h->out_chars += c;
      return JS_UNDEFINED;
    }
    case HOST_TIMER: {
      double id = 0, ms = 0;
      if (argc < 2 || JS_ToFloat64(ctx, &id, argv[0]) || JS_ToFloat64(ctx, &ms, argv[1]))
        return JS_EXCEPTION;
      if (armed_index(h, id) < 0) {
        if (h->armed_len >= h->max_timers) return JS_ThrowRangeError(ctx, "too many timers");
        if (h->armed_len == h->armed_cap) {
          int32_t cap = h->armed_cap ? h->armed_cap * 2 : 16;
          double *p = realloc(h->armed, sizeof(double) * cap);
          if (!p) return JS_ThrowOutOfMemory(ctx);
          h->armed = p;
          h->armed_cap = cap;
        }
        h->armed[h->armed_len++] = id;
      }
      int32_t at = waiting_set(h, id);
      if (at >= 0) {
        h->tev[at].ms = ms;
      } else if (push_timer_event(h, 1, id, ms)) {
        return JS_ThrowOutOfMemory(ctx);
      }
      return JS_UNDEFINED;
    }
    case HOST_CLEAR: {
      double id = 0;
      if (argc < 1 || JS_ToFloat64(ctx, &id, argv[0])) return JS_EXCEPTION;
      int i = armed_index(h, id);
      if (i >= 0) {
        h->armed[i] = h->armed[--h->armed_len];
        int32_t at = waiting_set(h, id);
        if (at >= 0) {
          memmove(h->tev + at, h->tev + at + 1, sizeof(TimerEvent) * (h->tev_len - at - 1));
          h->tev_len--;
        } else if (push_timer_event(h, 2, id, 0)) {
          return JS_ThrowOutOfMemory(ctx);
        }
      }
      return JS_UNDEFINED;
    }
    case HOST_CALL: {
      size_t ol = 0, al = 0;
      const char *op = argc > 0 ? JS_ToCStringLen(ctx, &ol, argv[0]) : NULL;
      if (!op) return JS_EXCEPTION;
      int allowed = 0;
      for (int32_t i = 0; i < h->ops_len; i++) {
        if (strlen(h->ops[i]) == ol && memcmp(h->ops[i], op, ol) == 0) allowed = 1;
      }
      if (!allowed) {
        size_t b = bytes_of_chars(op, ol, 40);
        JS_ThrowPlainError(ctx, "fs.%.*s is not available in this sandbox", (int)b, op);
        JS_FreeCString(ctx, op);
        return JS_EXCEPTION;
      }
      if (++h->host_calls > h->max_host_calls) {
        JS_FreeCString(ctx, op);
        return JS_ThrowRangeError(ctx, "too many file operations in one run (limit %d)",
                                  (int)h->max_host_calls);
      }
      const char *args = argc > 1 ? JS_ToCStringLen(ctx, &al, argv[1]) : NULL;
      if (!args) {
        JS_FreeCString(ctx, op);
        return JS_EXCEPTION;
      }
      if (h->calls_len == h->calls_cap) {
        int32_t cap = h->calls_cap ? h->calls_cap * 2 : 8;
        Call *p = realloc(h->calls, sizeof(Call) * cap);
        if (!p) {
          JS_FreeCString(ctx, op);
          JS_FreeCString(ctx, args);
          return JS_ThrowOutOfMemory(ctx);
        }
        h->calls = p;
        h->calls_cap = cap;
      }
      // The copies held until the call is settled are the run's memory too: a guest that queues
      // calls without waiting for them would grow the process past its limit.
      size_t held = ol + al + 2 * (1 + BLOCK_OVERHEAD);
      if (over(h, held)) {
        JS_FreeCString(ctx, op);
        JS_FreeCString(ctx, args);
        return JS_ThrowOutOfMemory(ctx);
      }
      JSValue funcs[2];
      JSValue promise = JS_NewPromiseCapability(ctx, funcs);
      if (JS_IsException(promise)) {
        JS_FreeCString(ctx, op);
        JS_FreeCString(ctx, args);
        return promise;
      }
      Call *c = &h->calls[h->calls_len++];
      c->id = ++h->next_call;
      c->op = dup_n(op, ol);
      c->args = dup_n(args, al);
      c->args_len = al;
      c->resolve = funcs[0];
      c->reject = funcs[1];
      c->held = held;
      c->delivered = 0;
      h->mem_used += held;
      JS_FreeCString(ctx, op);
      JS_FreeCString(ctx, args);
      return promise;
    }
    case HOST_RESOLVE: {
      size_t bl = 0, sl = 0;
      const char *base = argc > 0 ? JS_ToCStringLen(ctx, &bl, argv[0]) : NULL;
      const char *spec = argc > 1 ? JS_ToCStringLen(ctx, &sl, argv[1]) : NULL;
      if (!base || !spec) {
        JS_FreeCString(ctx, base);
        JS_FreeCString(ctx, spec);
        return JS_EXCEPTION;
      }
      char *path = resolve_path(ctx, base, spec, sl);
      JS_FreeCString(ctx, base);
      JS_FreeCString(ctx, spec);
      if (!path) return JS_EXCEPTION;
      JSValue v = JS_NewString(ctx, path);
      free(path);
      return v;
    }
    case HOST_COMPILE: {
      const char *path = argc > 0 ? JS_ToCString(ctx, argv[0]) : NULL;
      if (!path) return JS_EXCEPTION;
      Module *m = find_module(h, path);
      if (!m) {
        JS_FreeCString(ctx, path);
        return JS_EXCEPTION;
      }
      if (ends_with_ci(path, strlen(path), ".json")) {
        JS_FreeCString(ctx, path);
        return JS_NewStringLen(ctx, m->source, m->source_len);
      }
      static const char head[] = "(function (module, exports, require, __filename, __dirname) {";
      static const char tail[] = "\n})";
      size_t n = sizeof(head) - 1 + m->source_len + sizeof(tail) - 1;
      char *code = malloc(n + 1);
      if (!code) {
        JS_FreeCString(ctx, path);
        return JS_ThrowOutOfMemory(ctx);
      }
      memcpy(code, head, sizeof(head) - 1);
      memcpy(code + sizeof(head) - 1, m->source, m->source_len);
      memcpy(code + sizeof(head) - 1 + m->source_len, tail, sizeof(tail));
      JSValue fn = JS_Eval(ctx, code, n, path, JS_EVAL_TYPE_GLOBAL);
      free(code);
      JS_FreeCString(ctx, path);
      return fn;
    }
  }
  return JS_UNDEFINED;
}

// ── The API Dart calls ────────────────────────────────────────────────────────────────────────

QJSF_EXPORT Handle *qjsf_new(int64_t memory_limit, int64_t stack_bytes, int64_t max_out,
                             int32_t max_timers, int32_t max_host_calls) {
  Handle *h = calloc(1, sizeof(Handle));
  if (!h) return NULL;
  h->mem_limit = (size_t)memory_limit;
  h->rt = JS_NewRuntime2(&counting_malloc, h);
  if (!h->rt) {
    free(h);
    return NULL;
  }
  JS_SetMemoryLimit(h->rt, (size_t)memory_limit);
  JS_SetMaxStackSize(h->rt, (size_t)stack_bytes);
  JS_SetCanBlock(h->rt, false);
  JS_SetInterruptHandler(h->rt, interrupt_handler, h);
  JS_SetModuleLoaderFunc(h->rt, module_normalize, module_loader, h);
  h->deadline = INT64_MAX;
  h->ctx = JS_NewContext(h->rt);
  if (!h->ctx) {
    JS_FreeRuntime(h->rt);
    free(h);
    return NULL;
  }
  JS_SetContextOpaque(h->ctx, h);
  h->max_out = max_out;
  h->max_timers = max_timers;
  h->max_host_calls = max_host_calls;
  live_add(1);
  return h;
}

QJSF_EXPORT void qjsf_free(Handle *h) {
  if (!h) return;
  for (int32_t i = 0; i < h->cap; i++) {
    if (h->used[i]) JS_FreeValue(h->ctx, h->vals[i]);
  }
  for (int32_t i = 0; i < h->calls_len; i++) {
    JS_FreeValue(h->ctx, h->calls[i].resolve);
    JS_FreeValue(h->ctx, h->calls[i].reject);
    free(h->calls[i].op);
    free(h->calls[i].args);
  }
  JS_FreeContext(h->ctx);
  JS_FreeRuntime(h->rt);
  for (int32_t i = 0; i < h->mods_len; i++) {
    free(h->mods[i].path);
    free(h->mods[i].source);
    free(h->mods[i].es_source);
  }
  for (int32_t i = 0; i < h->ops_len; i++) free(h->ops[i]);
  free(h->ops);
  free(h->mods);
  free(h->calls);
  free(h->vals);
  free(h->used);
  free(h->out);
  free(h->tev);
  free(h->armed);
  free(h->text);
  free(h);
  live_add(-1);
}

// For a NativeFinalizer: the run's isolate died without freeing its runtime.
QJSF_EXPORT void qjsf_finalize(void *h) { qjsf_free((Handle *)h); }

QJSF_EXPORT int64_t qjsf_live(void) { return live_add(0); }

QJSF_EXPORT void qjsf_arm(Handle *h, int64_t budget_us) {
  h->deadline = now_ns() + budget_us * 1000;
}
QJSF_EXPORT void qjsf_stop(Handle *h) { h->stop = 1; }
QJSF_EXPORT int32_t qjsf_interrupted(Handle *h) { return h->interrupted; }
QJSF_EXPORT int32_t qjsf_oom(Handle *h) { return h->oom; }

QJSF_EXPORT int32_t qjsf_add_op(Handle *h, const char *op) {
  char **p = realloc(h->ops, sizeof(char *) * (h->ops_len + 1));
  if (!p) return -1;
  h->ops = p;
  h->ops[h->ops_len++] = dup_n(op, strlen(op));
  return 0;
}

QJSF_EXPORT void qjsf_enable_modules(Handle *h) { h->has_modules = 1; }

QJSF_EXPORT int32_t qjsf_add_module(Handle *h, const char *path, const char *source,
                                    int64_t source_len, const char *es, int64_t es_len) {
  if (h->mods_len == h->mods_cap) {
    int32_t cap = h->mods_cap ? h->mods_cap * 2 : 8;
    Module *p = realloc(h->mods, sizeof(Module) * cap);
    if (!p) return -1;
    h->mods = p;
    h->mods_cap = cap;
  }
  Module *m = &h->mods[h->mods_len++];
  m->path = dup_n(path, strlen(path));
  m->source = dup_n(source, (size_t)source_len);
  m->source_len = (size_t)source_len;
  m->es_source = dup_n(es, (size_t)es_len);
  m->es_len = (size_t)es_len;
  return 0;
}

QJSF_EXPORT int32_t qjsf_host_object(Handle *h) {
  static const char *names[] = {"log", "timer", "clear", "call", "resolve", "compile"};
  static const int lengths[] = {2, 2, 1, 2, 2, 1};
  JSValue o = JS_NewObject(h->ctx);
  for (int i = 0; i < 6; i++) {
    JS_SetPropertyStr(h->ctx, o, names[i],
                      JS_NewCFunctionMagic(h->ctx, host_fn, names[i], lengths[i],
                                           JS_CFUNC_generic_magic, i));
  }
  return put(h, o);
}

// Evaluate code (NUL-terminated, `len` bytes). flags: QuickJS's JS_EVAL_* flags. A module is
// compiled, its namespace put in *ns, and run: *out is the promise of its evaluation.
// Returns 0, or 1 with the exception in *out.
QJSF_EXPORT int32_t qjsf_eval(Handle *h, const char *code, int64_t len, const char *filename,
                              int32_t flags, int32_t *out, int32_t *ns) {
  enter(h);
  JSValue v;
  if ((flags & JS_EVAL_TYPE_MASK) == JS_EVAL_TYPE_MODULE) {
    JSValue fn = JS_Eval(h->ctx, code, (size_t)len, filename, flags | JS_EVAL_FLAG_COMPILE_ONLY);
    if (JS_IsException(fn)) {
      v = fn;
    } else {
      JSModuleDef *m = JS_VALUE_GET_PTR(fn);
      // Resolve (load the imports) and run; the namespace after a successful link.
      v = JS_EvalFunction(h->ctx, fn);
      if (!JS_IsException(v) && ns) *ns = put(h, JS_GetModuleNamespace(h->ctx, m));
    }
  } else {
    v = JS_Eval(h->ctx, code, (size_t)len, filename, flags);
  }
  leave(h);
  if (JS_IsException(v)) {
    *out = put(h, JS_GetException(h->ctx));
    return 1;
  }
  *out = put(h, v);
  return 0;
}

QJSF_EXPORT int32_t qjsf_call(Handle *h, int32_t fn, int32_t argc, const int32_t *argv,
                              int32_t *out) {
  JSValue args[8];
  if (argc > 8) argc = 8;
  for (int i = 0; i < argc; i++) args[i] = get(h, argv[i]);
  enter(h);
  JSValue v = JS_Call(h->ctx, get(h, fn), JS_UNDEFINED, argc, args);
  leave(h);
  if (JS_IsException(v)) {
    *out = put(h, JS_GetException(h->ctx));
    return 1;
  }
  *out = put(h, v);
  return 0;
}

QJSF_EXPORT int32_t qjsf_get(Handle *h, int32_t obj, const char *name, int32_t *out) {
  enter(h);
  JSValue v = JS_GetPropertyStr(h->ctx, get(h, obj), name);
  leave(h);
  if (JS_IsException(v)) {
    *out = put(h, JS_GetException(h->ctx));
    return 1;
  }
  *out = put(h, v);
  return 0;
}

QJSF_EXPORT int32_t qjsf_string(Handle *h, const char *s, int64_t len) {
  return put(h, JS_NewStringLen(h->ctx, s, (size_t)len));
}

QJSF_EXPORT int32_t qjsf_number(Handle *h, double n) { return put(h, JS_NewFloat64(h->ctx, n)); }

QJSF_EXPORT void qjsf_release(Handle *h, int32_t id) {
  if (id < 0 || id >= h->cap || !h->used[id]) return;
  JS_FreeValue(h->ctx, h->vals[id]);
  h->used[id] = 0;
}

// The value as a string (String(v)), or NULL when that threw. Valid until the next text call.
QJSF_EXPORT const char *qjsf_to_string(Handle *h, int32_t id, int64_t *len) {
  size_t n = 0;
  enter(h);
  const char *s = JS_ToCStringLen(h->ctx, &n, get(h, id));
  leave(h);
  if (!s) {
    JS_FreeValue(h->ctx, JS_GetException(h->ctx));
    return NULL;
  }
  const char *t = set_text(h, s, n);
  JS_FreeCString(h->ctx, s);
  *len = (int64_t)n;
  return t;
}

// -1 not a promise, 0 pending, 1 fulfilled, 2 rejected.
QJSF_EXPORT int32_t qjsf_promise_state(Handle *h, int32_t id) {
  return (int32_t)JS_PromiseState(h->ctx, get(h, id));
}

QJSF_EXPORT int32_t qjsf_promise_result(Handle *h, int32_t id) {
  return put(h, JS_PromiseResult(h->ctx, get(h, id)));
}

// Run the pending jobs until none is left. 0, or 1 with the exception in *err.
QJSF_EXPORT int32_t qjsf_run_jobs(Handle *h, int32_t *err) {
  JSContext *c;
  enter(h);
  for (;;) {
    int r = JS_ExecutePendingJob(h->rt, &c);
    if (r < 0) {
      leave(h);
      *err = put(h, JS_GetException(c));
      return 1;
    }
    if (r == 0) break;
  }
  leave(h);
  return 0;
}

// What console.* printed so far, and whether it was cut.
QJSF_EXPORT const char *qjsf_stdout(Handle *h, int64_t *len) {
  *len = (int64_t)h->out_len;
  return h->out ? h->out : "";
}
QJSF_EXPORT int64_t qjsf_stdout_chars(Handle *h) { return h->out_chars; }
QJSF_EXPORT int32_t qjsf_truncated(Handle *h) { return h->truncated; }

// The next timer event: 0 none, 1 set (id, ms), 2 clear (id).
QJSF_EXPORT int32_t qjsf_next_timer(Handle *h, double *id, double *ms) {
  if (h->tev_head == h->tev_len) {
    h->tev_head = h->tev_len = 0;
    return 0;
  }
  TimerEvent e = h->tev[h->tev_head++];
  *id = e.id;
  *ms = e.ms;
  return e.kind;
}

// A timer Dart is about to fire (a one-shot one is no longer armed; an interval re-arms itself).
QJSF_EXPORT void qjsf_timer_fired(Handle *h, double id) {
  int i = armed_index(h, id);
  if (i >= 0) h->armed[i] = h->armed[--h->armed_len];
}

QJSF_EXPORT int32_t qjsf_armed_timers(Handle *h) { return h->armed_len; }

// The next file call not yet handed to Dart: its id, or 0. *op and *args are valid until the
// next text call.
QJSF_EXPORT int32_t qjsf_next_call(Handle *h, const char **op, const char **args,
                                   int64_t *args_len) {
  for (int32_t i = 0; i < h->calls_len; i++) {
    Call *c = &h->calls[i];
    if (c->delivered) continue;
    c->delivered = 1;
    *op = c->op;
    *args = c->args;
    *args_len = (int64_t)c->args_len;
    return c->id;
  }
  return 0;
}

// Settle a file call's promise: ok = resolve with `text` as a string (empty = undefined), else
// reject with an Error whose message is `text`. Jobs run with the next qjsf_run_jobs.
QJSF_EXPORT int32_t qjsf_settle_call(Handle *h, int32_t id, int32_t ok, const char *text,
                                     int64_t len) {
  for (int32_t i = 0; i < h->calls_len; i++) {
    Call *c = &h->calls[i];
    if (c->id != id) continue;
    enter(h);
    JSValue arg;
    if (ok) {
      arg = JS_NewStringLen(h->ctx, text, (size_t)len);
    } else {
      arg = JS_NewError(h->ctx);
      JS_SetPropertyStr(h->ctx, arg, "message", JS_NewStringLen(h->ctx, text, (size_t)len));
    }
    JSValue r = JS_Call(h->ctx, ok ? c->resolve : c->reject, JS_UNDEFINED, 1, &arg);
    leave(h);
    JS_FreeValue(h->ctx, arg);
    int32_t failed = JS_IsException(r);
    if (failed) JS_FreeValue(h->ctx, JS_GetException(h->ctx));
    JS_FreeValue(h->ctx, r);
    JS_FreeValue(h->ctx, c->resolve);
    JS_FreeValue(h->ctx, c->reject);
    free(c->op);
    free(c->args);
    h->mem_used = h->mem_used > c->held ? h->mem_used - c->held : 0;
    memmove(h->calls + i, h->calls + i + 1, sizeof(Call) * (h->calls_len - i - 1));
    h->calls_len--;
    return failed;
  }
  return -1;
}
