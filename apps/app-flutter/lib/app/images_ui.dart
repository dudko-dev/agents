// Settings → Images as the app draws it (`ui/Settings.tsx`' `ImagesSection` over
// `CapabilityPicker`): one picker - Off, or a connected provider that makes pictures -, that
// provider's image model attached under it, what leaves with a picture of the person, and what
// the assistant does when asked for a picture - and "On this device · <model>" (the app's device
// row: its consent, download, Stop, Delete; `../ondevice/device_option_picker.dart`). English as
// the app's `en.ts` (`img.*`); the words about pictures on the person's own server are not here:
// the demo has none.

import 'package:dudko_agent/dudko_agent.dart';
import 'package:material_ui/material_ui.dart';

import '../ondevice/device_option_picker.dart';
import '../settings/controls.dart';
import '../settings/look.dart';
import 'controls.dart';
import 'images.dart';

/// The app's words (`img.*`), the demo's where the app names what is not here.
const imagesTitle = 'Images';
const imagesLead =
    'The assistant can make pictures with an image model of a connected provider. Each picture is '
    'paid for with your key.';
const imagesLeadOff =
    'The assistant can make pictures with an image model of a connected provider (each picture '
    'paid for with your key).';
const imagesNone =
    'None of the connected providers can make images here. Google AI and OpenAI can.';
const imagesPicturesNote =
    'Ask me: once per chat, the assistant asks whether to generate an image (it uses this key’s '
    'image quota) or to draw it as SVG.';
const imagesNoReferences =
    'This image model works from words alone: it cannot use a photo you attach, so a picture of '
    'you will not look like you.';
String imagesReferences(String provider) =>
    'For a picture of you or of something you show (an attached photo, a picture in your files), '
    'the assistant sends that picture to $provider with the prompt, so that the result looks like '
    'it.';
String imagesNoModel(String provider) => 'This $provider key lists no image model.';

/// The app's `img.leadDevice`.
String imagesLeadDevice(String model) =>
    'The assistant makes pictures with $model on this device. It runs here: free, and offline once '
    'the model is downloaded.';

/// The app's `img.deviceNoteCpu`, as this app shows the picture's progress (its Stop is the
/// chat's).
String imagesDeviceNote(String model) =>
    'Pictures are made by $model on this device: the description is not sent anywhere, and it is '
    'free. A picture is 512 × 512 pixels and takes a few minutes; the chat’s Stop stops it.';

/// The app's `img.picturesNoteDevice`.
const imagesPicturesNoteDevice =
    'Ask me: once per chat, the assistant asks whether to generate an image (made on this device, '
    'free) or to draw it as SVG.';

const _pictureLabel = {'ask': 'Ask me', 'generate': 'Always generate', 'draw': 'Always draw'};

/// Settings → Images.
class ImagesSection extends StatelessWidget {
  const ImagesSection({
    super.key,
    required this.connected,
    required this.provider,
    required this.onProvider,
    required this.listing,
    required this.model,
    required this.onModel,
    required this.pictures,
    required this.onPictures,
    required this.nameOf,
    this.device,
  });
  final List<String> connected;

  /// "On this device" (null: not offered here); chosen while [provider] is `device`.
  final DeviceOption? device;

  /// The provider in use (the person's choice, or the app's pick), or none (Off).
  final String? provider;

  /// Another provider chosen; '' is Off.
  final ValueChanged<String> onProvider;

  /// That provider's listing (null: not read yet).
  final List<ModelInfo>? listing;

  /// The person's image model of that provider ('' : the app's pick).
  final String model;
  final ValueChanged<String> onModel;
  final String pictures;
  final ValueChanged<String> onPictures;
  final String Function(String provider) nameOf;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    final able = connected.where(canMakeImages).toList();
    final onDevice = device != null && provider == deviceImageProvider;
    final deviceReady = onDevice && device!.choice.status.ready;
    final p = onDevice ? null : provider;
    final listed = listing ?? const <ModelInfo>[];
    final pick = p == null ? null : pickImageModel(p, listed, model.isEmpty ? null : model);
    final auto = p == null ? null : pickImageModel(p, listed);
    final candidates = p == null ? const <ModelInfo>[] : imageModels(p, listed);
    final name = p == null ? '' : nameOf(p);
    final small = look.text(size: 14, color: look.muted).copyWith(height: 1.55);
    Widget label(String text) =>
        Text(text, style: look.text(weight: const FontWeight(550)).copyWith(height: 1.55));
    // `.capick__attached`: the model under the provider, a line of the strong border at its start.
    Widget attached(List<Widget> children) => Container(
      margin: const EdgeInsetsDirectional.only(start: 12),
      padding: const EdgeInsetsDirectional.only(start: 12),
      decoration: BoxDecoration(
        border: BorderDirectional(start: BorderSide(color: look.borderStrong, width: 2)),
      ),
      child: Gapped(gap: 8, children: children),
    );
    return KeyedSubtree(
      key: const ValueKey('images'),
      child: AppSection(
        title: imagesTitle,
        children: [
          Lead(
            onDevice
                ? imagesLeadDevice(device!.choice.model.label)
                : p == null
                ? imagesLeadOff
                : imagesLead,
            key: const ValueKey('image-lead'),
            size: 16,
          ),
          if (able.isEmpty && device == null)
            const AppNote(imagesNone, key: ValueKey('image-none'))
          else
            Gapped(
              gap: 12,
              children: [
                Gapped(
                  gap: 8,
                  children: [
                    DeviceOptionPicker(
                      id: 'image',
                      label: 'Provider',
                      value: onDevice ? '' : p ?? '',
                      options: [
                        const SelectOption('', 'Off'),
                        for (final id in able) SelectOption(id, nameOf(id)),
                      ],
                      onChanged: onProvider,
                      device: device,
                    ),
                    if (able.isEmpty && !onDevice)
                      const AppNote(imagesNone, key: ValueKey('image-none')),
                    if (p != null && pick != null && auto != null)
                      attached([
                        Gapped(
                          gap: 6,
                          children: [
                            label('Image model'),
                            SelectBox<String>(
                              key: const ValueKey('image-model'),
                              app: true,
                              value: pick.chosen ? pick.model.id : '',
                              semanticLabel: 'Image model',
                              options: [
                                SelectOption('', 'Automatic: ${auto.model.label}'),
                                for (final m in candidates)
                                  SelectOption(
                                    m.id,
                                    m.label == m.id ? m.id : '${m.label} · ${m.id}',
                                  ),
                              ],
                              onChanged: onModel,
                            ),
                          ],
                        ),
                      ]),
                    if (p != null && listing != null && pick == null) AppNote(imagesNoModel(name)),
                    // What leaves with a picture of the person: their own picture, to this provider.
                    if (deviceReady)
                      Text(
                        imagesNoReferences,
                        key: const ValueKey('image-references'),
                        style: small,
                      ),
                    if (p != null && pick != null)
                      Text(
                        imagesTakeReferences(p, pick.model)
                            ? imagesReferences(name)
                            : imagesNoReferences,
                        key: const ValueKey('image-references'),
                        style: small,
                      ),
                  ],
                ),
                // Only with an image model: without one the assistant always draws.
                if ((p != null && pick != null) || deviceReady)
                  Semantics(
                    key: const ValueKey('image-pictures'),
                    container: true,
                    label: 'When I ask for a picture',
                    child: Gapped(
                      gap: 0,
                      children: [
                        label('When I ask for a picture'),
                        Wrap(
                          spacing: 20,
                          children: [
                            for (final choice in pictureChoices)
                              _PictureOption(
                                key: ValueKey('image-pictures-$choice'),
                                label: _pictureLabel[choice]!,
                                selected: pictures == choice,
                                onSelect: () => onPictures(choice),
                              ),
                          ],
                        ),
                        Text(
                          deviceReady ? imagesPicturesNoteDevice : imagesPicturesNote,
                          key: const ValueKey('image-ask-note'),
                          style: small,
                        ),
                      ],
                    ),
                  ),
              ],
            ),
        ],
      ),
    );
  }
}

/// `.choice__option`: a radio and its words, 44 high.
class _PictureOption extends StatelessWidget {
  const _PictureOption({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelect,
  });
  final String label;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      inMutuallyExclusiveGroup: true,
      checked: selected,
      button: true,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onSelect,
        behavior: HitTestBehavior.opaque,
        child: MouseRegion(
          cursor: SystemMouseCursors.click,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                AppRadio(on: selected),
                const SizedBox(width: 10),
                Text(label, style: look.text()),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
