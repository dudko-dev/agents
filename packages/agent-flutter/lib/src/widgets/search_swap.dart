// A panel's list and its search results in one place: one cross-fades into the other, neither ever
// leaves the area empty, and the list stays built while it is hidden - so it comes back at the
// scroll place it had.

import 'package:flutter/widgets.dart';

class SearchSwap extends StatefulWidget {
  const SearchSwap({
    super.key,
    required this.showResults,
    required this.list,
    required this.results,
    required this.duration,
    required this.curve,
  });
  final bool showResults;
  final Widget list;
  final Widget results;

  /// The fade's length (zero: at once).
  final Duration duration;
  final Curve curve;

  @override
  State<SearchSwap> createState() => _SearchSwapState();
}

class _SearchSwapState extends State<SearchSwap> with SingleTickerProviderStateMixin {
  late final AnimationController _fade = AnimationController(
    vsync: this,
    value: widget.showResults ? 1 : 0,
    duration: widget.duration,
  )..addStatusListener((_) => setState(() {}));
  // The two add up to one all the way: the area is never faint.
  late final _resultsOpacity = CurvedAnimation(parent: _fade, curve: widget.curve);
  late final _listOpacity = ReverseAnimation(_resultsOpacity);

  /// The results as they were last shown: they stay while they fade out.
  Widget? _kept;

  @override
  void didUpdateWidget(SearchSwap oldWidget) {
    super.didUpdateWidget(oldWidget);
    _fade.duration = widget.duration;
    if (!widget.showResults && oldWidget.showResults) _kept = oldWidget.results;
    if (widget.showResults != oldWidget.showResults) {
      if (widget.duration == Duration.zero) {
        _fade.value = widget.showResults ? 1 : 0;
      } else if (widget.showResults) {
        _fade.forward();
      } else {
        _fade.reverse();
      }
    }
  }

  @override
  void dispose() {
    _fade.dispose();
    super.dispose();
  }

  // A side that is not the one in use takes no pointer, keyboard or screen reader.
  Widget _side(Widget child, Animation<double> opacity, {required bool current}) => IgnorePointer(
    ignoring: !current,
    child: ExcludeFocus(
      excluding: !current,
      child: ExcludeSemantics(
        excluding: !current,
        child: FadeTransition(opacity: opacity, child: child),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final showing = widget.showResults;
    final hideList = showing && _fade.isCompleted;
    final dropResults = !showing && _fade.isDismissed;
    if (dropResults) _kept = null;
    return Stack(
      fit: StackFit.expand,
      children: [
        Offstage(
          offstage: hideList,
          child: TickerMode(
            enabled: !hideList,
            child: _side(widget.list, _listOpacity, current: !showing),
          ),
        ),
        if (!dropResults)
          _side(showing ? widget.results : _kept!, _resultsOpacity, current: showing),
      ],
    );
  }
}
