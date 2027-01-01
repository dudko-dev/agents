// What appears under a person's finger must take no press meant for what was there before: the
// second tap of a double one opens no microphone and allows nothing.

import 'dart:async';

import 'package:flutter/widgets.dart';

/// How long after something appeared under a finger a press is not taken.
const pressSettles = Duration(milliseconds: 700);

/// Takes no press for [pressSettles] after it appears: not a tap, not a screen reader's, and not
/// one begun then and released later. It looks the same meanwhile.
class SettledPress extends StatefulWidget {
  const SettledPress({super.key, required this.child});
  final Widget child;

  @override
  State<SettledPress> createState() => _SettledPressState();
}

class _SettledPressState extends State<SettledPress> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer(pressSettles, () => setState(() => _timer = null));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      AbsorbPointer(absorbing: _timer != null, child: widget.child);
}
