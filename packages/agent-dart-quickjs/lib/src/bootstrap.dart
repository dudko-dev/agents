// The guest's own runtime, evaluated inside it before the program: a COPY of `BOOTSTRAP` in
// packages/agent-web/src/sandbox/engine.ts (the browser core's sandbox), character for character -
// console, the printer, the result's serializer, error reading, timers, `fs`, `require`.
// `test/bootstrap_test.dart` compares the two; change both.
//
// It shares its realm with the program and may be tampered with by it - which only ever damages
// the program's own output: the host takes nothing from it but strings.

const bootstrapSource = r'''(function (host, cfg) {
  'use strict';
  var g = globalThis, J = JSON, S = String, E = Error, P = Promise, M = Map, R = Reflect;
  var hostLog = host.log, hostTimer = host.timer, hostClear = host.clear;
  var hostCall = host.call, hostResolve = host.resolve, hostCompile = host.compile;
  function inspect(v, depth, seen) {
    var t = typeof v;
    if (t === 'string') return depth ? J.stringify(v) : v;
    if (t === 'bigint') return S(v) + 'n';
    if (t === 'function') return '[Function' + (v.name ? ': ' + v.name : '') + ']';
    if (t !== 'object' || v === null) return S(v);
    if (v instanceof E) return S(v.name) + ': ' + S(v.message) + (v.stack ? '\n' + S(v.stack).replace(/\n$/, '') : '');
    if (seen.indexOf(v) >= 0) return '[Circular]';
    if (depth > 4) return Array.isArray(v) ? '[Array]' : '[Object]';
    if (v instanceof Date) return isNaN(v) ? 'Invalid Date' : v.toISOString();
    if (v instanceof RegExp) return S(v);
    seen.push(v);
    var parts = [], out, i, keys;
    if (Array.isArray(v)) {
      for (i = 0; i < v.length && i < 100; i++) parts.push(inspect(v[i], depth + 1, seen));
      if (v.length > 100) parts.push('... ' + (v.length - 100) + ' more');
      out = parts.length ? '[ ' + parts.join(', ') + ' ]' : '[]';
    } else if (v instanceof M) {
      v.forEach(function (val, key) { if (parts.length < 50) parts.push(inspect(key, depth + 1, seen) + ' => ' + inspect(val, depth + 1, seen)); });
      out = 'Map(' + v.size + ') {' + (parts.length ? ' ' + parts.join(', ') + ' ' : '') + '}';
    } else if (v instanceof Set) {
      v.forEach(function (val) { if (parts.length < 50) parts.push(inspect(val, depth + 1, seen)); });
      out = 'Set(' + v.size + ') {' + (parts.length ? ' ' + parts.join(', ') + ' ' : '') + '}';
    } else {
      keys = Object.keys(v);
      for (i = 0; i < keys.length && i < 50; i++) parts.push(keys[i] + ': ' + inspect(v[keys[i]], depth + 1, seen));
      if (keys.length > 50) parts.push('... ' + (keys.length - 50) + ' more');
      out = parts.length ? '{ ' + parts.join(', ') + ' }' : '{}';
    }
    seen.pop();
    return out;
  }
  function print(level) {
    return function () {
      var s = '', i;
      try {
        for (i = 0; i < arguments.length && s.length <= cfg.max; i++) s += (i ? ' ' : '') + inspect(arguments[i], 0, []);
      } catch (e) { s += '[unprintable]'; }
      hostLog(level, s.length > cfg.max ? s.slice(0, cfg.max + 1) : s);
    };
  }
  g.console = { log: print(''), info: print(''), debug: print(''), trace: print(''), warn: print('warn'), error: print('error') };
  function plain(v, depth, seen, budget) {
    var t = typeof v, out, i, keys;
    if ((budget.n -= 1) < 0) { budget.cut = true; return '[Truncated]'; }
    if (v === null || t === 'boolean' || t === 'undefined') return v;
    if (t === 'string') { if (v.length > cfg.max) { budget.cut = true; return v.slice(0, cfg.max); } return v; }
    if (t === 'number') return isFinite(v) ? v : S(v);
    if (t === 'bigint') return S(v) + 'n';
    if (t === 'symbol') return S(v);
    if (t === 'function') return '[Function' + (v.name ? ': ' + v.name : '') + ']';
    if (v instanceof E) return { name: S(v.name), message: S(v.message) };
    if (seen.indexOf(v) >= 0) return '[Circular]';
    if (depth >= 8) return Array.isArray(v) ? '[Array]' : '[Object]';
    if (v instanceof Date) return isNaN(v) ? null : v.toISOString();
    seen.push(v);
    if (v instanceof M) { out = []; v.forEach(function (val, key) { out.push([plain(key, depth + 1, seen, budget), plain(val, depth + 1, seen, budget)]); }); }
    else if (v instanceof Set) { out = []; v.forEach(function (val) { out.push(plain(val, depth + 1, seen, budget)); }); }
    else if (Array.isArray(v)) { out = []; for (i = 0; i < v.length && budget.n >= 0; i++) out.push(plain(v[i], depth + 1, seen, budget)); }
    else { out = {}; keys = Object.keys(v); for (i = 0; i < keys.length && budget.n >= 0; i++) out[keys[i]] = plain(v[keys[i]], depth + 1, seen, budget); }
    seen.pop();
    return out;
  }
  function serialize(v, max) {
    if (v === undefined) return '';
    var budget = { n: 20000, cut: false }, text;
    try { text = J.stringify(plain(v, 0, [], budget)); } catch (e) { text = J.stringify('[unserializable]'); }
    if (text === undefined) return '';
    if (text.length > max) return 'T' + text.slice(0, max);
    return (budget.cut ? 'C' : 'J') + text;
  }
  function describe(e) {
    var name = 'Error', message = '', stack = '';
    try {
      if (e instanceof E || (e && typeof e === 'object' && typeof e.message === 'string')) {
        name = S(e.name || 'Error'); message = S(e.message); stack = typeof e.stack === 'string' ? e.stack : '';
      } else { message = 'thrown: ' + inspect(e, 1, []); }
    } catch (x) { message = '[unprintable error]'; }
    return J.stringify([name.slice(0, cfg.nameMax), message.slice(0, cfg.textMax), stack.slice(0, cfg.textMax)]);
  }
  var timers = new M(), nextTimer = 1;
  function timer(repeat) {
    return function (fn, ms) {
      if (typeof fn !== 'function') throw new TypeError('the first argument must be a function');
      if (timers.size >= cfg.maxTimers) throw new RangeError('too many timers');
      var id = nextTimer++;
      ms = +ms; if (!(ms >= 0)) ms = 0; if (ms > 2147483647) ms = 2147483647;
      if (repeat && ms < 1) ms = 1;
      timers.set(id, { fn: fn, args: Array.prototype.slice.call(arguments, 2), ms: ms, repeat: repeat });
      hostTimer(id, ms);
      return id;
    };
  }
  function clear(id) { if (timers.delete(id)) hostClear(id); }
  function fire(id) {
    var t = timers.get(id);
    if (!t) return;
    if (t.repeat) hostTimer(id, t.ms); else timers.delete(id);
    R.apply(t.fn, undefined, t.args);
  }
  g.setTimeout = timer(false); g.setInterval = timer(true);
  g.clearTimeout = clear; g.clearInterval = clear;
  g.queueMicrotask = function (fn) { P.resolve().then(fn); };
  if (cfg.ops.length) {
    var fs = {};
    cfg.ops.forEach(function (op) {
      fs[op] = function () {
        var text;
        try { text = J.stringify(Array.prototype.slice.call(arguments)); } catch (e) { return P.reject(new TypeError('fs.' + op + ': the arguments must be plain data')); }
        if (text.length > cfg.maxCall) return P.reject(new RangeError('fs.' + op + ': the arguments are too large'));
        return hostCall(op, text).then(function (r) { return r === '' ? undefined : J.parse(r); });
      };
    });
    g.fs = fs;
  }
  var loaded = new M();
  function requireFrom(base) {
    return function require(spec) {
      var path = hostResolve(base, S(spec)), mod = loaded.get(path), made;
      if (mod) return mod.exports;
      mod = { exports: {} };
      loaded.set(path, mod);
      made = hostCompile(path);
      if (typeof made === 'string') mod.exports = J.parse(made);
      else made.call(mod.exports, mod, mod.exports, requireFrom(path), path, path.slice(0, Math.max(1, path.lastIndexOf('/'))));
      return mod.exports;
    };
  }
  g.require = requireFrom(cfg.filename);
  return { fire: fire, serialize: serialize, describe: describe };
})''';
