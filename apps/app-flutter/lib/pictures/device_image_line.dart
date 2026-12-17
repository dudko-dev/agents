// A picture being made on this device as the chat shows it (the app's `DeviceImageLine` in
// `ui/ChatScreen.tsx`): a line above the composer while `generate_image` "On this device" runs -
// minutes, not seconds - with how far it is (the model loading, then the share of its steps made)
// and Stop, which stops that picture only (its runtime is closed; the tool says it was stopped and
// the answer goes on). The chat's own Stop stops it too. English as the app's `en.ts`
// (`img.deviceLoading`, `img.deviceMaking`, `od.stop`).

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../settings/look.dart';
import 'pictures.dart';

/// The words of the line for [progress] (`(0, 0)`: the model is loaded): the app's.
String deviceImageLineText((int, int) progress, String model) {
  final (done, total) = progress;
  return total > 0
      ? tr('img.deviceMaking', {'percent': '${(done * 100) ~/ total}'})
      : tr('img.deviceLoading', {'model': model});
}

/// The line above the composer while [device] makes a picture; nothing while it makes none.
class DeviceImageLine extends StatelessWidget {
  const DeviceImageLine({super.key, required this.device});
  final DevicePicturesController device;

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<(int, int)?>(
    valueListenable: device.progress,
    builder: (context, progress, _) {
      if (progress == null) return const SizedBox.shrink();
      final look = DemoLook.read(context);
      final (done, total) = progress;
      return Semantics(
        liveRegion: true,
        container: true,
        child: Container(
          key: const ValueKey('device-image-progress'),
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: look.soft,
            borderRadius: BorderRadius.circular(look.radiusSm),
            border: Border.all(color: look.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              Wrap(
                spacing: 12,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    deviceImageLineText(progress, device.model.label),
                    style: look.text(size: 14).copyWith(height: 1.5),
                  ),
                  AppButton(
                    key: const ValueKey('device-image-stop'),
                    label: tr('od.stop'),
                    small: true,
                    onPressed: device.stopPicture,
                  ),
                ],
              ),
              // The share made, as the download's bar (none while the model is loaded).
              if (total > 0) ...[
                const SizedBox(height: 8),
                ClipRRect(
                  key: const ValueKey('device-image-bar'),
                  borderRadius: BorderRadius.circular(4),
                  child: SizedBox(
                    height: 8,
                    child: Stack(
                      children: [
                        Positioned.fill(child: ColoredBox(color: look.panel2)),
                        FractionallySizedBox(
                          alignment: AlignmentDirectional.centerStart,
                          heightFactor: 1,
                          widthFactor: (done / total).clamp(0, 1).toDouble(),
                          child: ColoredBox(color: look.accent),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      );
    },
  );
}
