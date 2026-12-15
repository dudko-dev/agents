// The orderings of the model choice as JavaScript makes them: `Array.prototype.sort` is stable
// (Dart's `List.sort` is not), a comparator's NaN is "equal", `a || b` falls through on 0 and on
// NaN, and `String.prototype.localeCompare` orders as ICU's root collation does (punctuation, then
// digits, then letters without regard to case, lower case first on a tie). So the same listings
// give the same picks on both sides.

/// A JavaScript comparator's result as Dart's: the sign, NaN → 0.
int sign(num d) => d > 0 ? 1 : (d < 0 ? -1 : 0);

/// JavaScript's `a || b` over comparator results: [a] unless it is 0 or NaN.
num or(num a, num Function() b) => a != 0 && !a.isNaN ? a : b();

/// A stable sort (merge sort), as `Array.prototype.sort`; returns a new list.
List<T> sortedStable<T>(Iterable<T> items, num Function(T a, T b) compare) {
  final list = items.toList();
  if (list.length < 2) return list;
  var src = list;
  var dst = List<T>.of(list);
  for (var width = 1; width < src.length; width *= 2) {
    for (var lo = 0; lo < src.length; lo += 2 * width) {
      final mid = (lo + width).clamp(0, src.length);
      final hi = (lo + 2 * width).clamp(0, src.length);
      var i = lo, j = mid, k = lo;
      while (i < mid && j < hi) {
        dst[k++] = sign(compare(src[j], src[i])) < 0 ? src[j++] : src[i++];
      }
      while (i < mid) {
        dst[k++] = src[i++];
      }
      while (j < hi) {
        dst[k++] = src[j++];
      }
    }
    final t = src;
    src = dst;
    dst = t;
  }
  return src;
}

/// ICU's root order of the ASCII punctuation and symbols (all before digits and letters).
const _punctuation = '_-,;:!?.\'"()[]{}@*/\\&#%`^+<=>|~\$';

int _primary(int c) {
  final ch = String.fromCharCode(c);
  final p = _punctuation.indexOf(ch);
  if (p >= 0) return p;
  if (c == 0x20) return -1;
  if (c >= 0x30 && c <= 0x39) return 100 + c - 0x30;
  if (c >= 0x61 && c <= 0x7a) return 200 + c - 0x61;
  if (c >= 0x41 && c <= 0x5a) return 200 + c - 0x41;
  return 1000 + c;
}

/// `a.localeCompare(b)` for model ids (ICU root collation, approximated for ASCII).
int localeCompare(String a, String b) {
  final n = a.length < b.length ? a.length : b.length;
  for (var i = 0; i < n; i++) {
    final d = _primary(a.codeUnitAt(i)) - _primary(b.codeUnitAt(i));
    if (d != 0) return sign(d);
  }
  if (a.length != b.length) return sign(a.length - b.length);
  // Equal but for case: lower case first.
  for (var i = 0; i < n; i++) {
    final x = a.codeUnitAt(i), y = b.codeUnitAt(i);
    if (x != y) return x > y ? -1 : 1;
  }
  return 0;
}
