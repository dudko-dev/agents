import 'package:flutter/material.dart';
import 'package:native_check/native_check.dart';

void main() => runApp(const _App());

class _App extends StatelessWidget {
  const _App();

  @override
  Widget build(BuildContext context) => MaterialApp(
    home: Scaffold(
      body: Center(
        child: FutureBuilder<NativeCheckResult>(
          future: nativeCheck(),
          builder: (context, s) => Text(
            s.hasData
                ? 'store ${s.data!.storeLibrary}, sandbox ${s.data!.sandboxLibrary}'
                : '${s.error ?? 'checking'}',
          ),
        ),
      ),
    ),
  );
}
