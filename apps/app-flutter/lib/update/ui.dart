// What the person sees of an update: a quiet band over the screens (a newer version is there, its
// download, the restart; on the web, the reload) and Settings → App and data → Updates (the
// switch, the check by hand).

import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../app/controls.dart';
import '../app/i18n.dart';
import '../settings/controls.dart' show Gapped;
import '../settings/look.dart';
import 'controller.dart';
import 'release.dart';
import 'web_update.dart';

/// The words for why an update or a check did not happen.
String updateErrorText(UpdateError error) {
  final detail = error.detail ?? '';
  return switch (error.problem) {
    UpdateProblem.network => tr('fl.update.err.network', {'host': updateOrigin.host}),
    UpdateProblem.server => tr('fl.update.err.server', {'detail': detail}),
    UpdateProblem.manifest ||
    UpdateProblem.noBuild ||
    UpdateProblem.offSite ||
    UpdateProblem.version => tr('fl.update.err.release'),
    UpdateProblem.size ||
    UpdateProblem.digest ||
    UpdateProblem.archive => tr('fl.update.err.damaged'),
    UpdateProblem.signature => tr('fl.update.err.signature'),
    UpdateProblem.notWritable => tr('fl.update.err.notWritable', {
      'folder': detail,
      'host': updateOrigin.host,
    }),
    UpdateProblem.foreignFiles => tr('fl.update.err.foreignFiles', {'files': detail}),
    UpdateProblem.translocated => tr('fl.update.err.translocated'),
    UpdateProblem.helper || UpdateProblem.unknown => tr('fl.update.err.failed', {
      'detail': detail.isEmpty ? error.problem.name : detail,
    }),
  };
}

/// The screens with the update's band over them. While the app restarts, nothing under the band
/// takes a tap or a key.
class UpdateFrame extends StatelessWidget {
  const UpdateFrame({super.key, required this.updates, required this.child});
  final UpdateController updates;
  final Widget child;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: updates,
    child: child,
    builder: (context, child) {
      final restarting = updates.stage == UpdateStage.restarting;
      // Whether the band has something to say (`UpdateBanner`).
      final banded = switch (updates.stage) {
        UpdateStage.idle || UpdateStage.checking =>
          updates.failedVersion != null ||
              (updates.updateFailed && updates.error != null) ||
              updates.offered != null,
        _ => true,
      };
      return _UnderBand(
        band: UpdateBanner(updates: updates),
        banded: banded,
        child: ExcludeFocus(
          excluding: restarting,
          child: IgnorePointer(ignoring: restarting, child: child),
        ),
      );
    },
  );
}

/// The web build's line: a newer one is deployed, and loading the page again takes it.
class WebUpdateFrame extends StatelessWidget {
  const WebUpdateFrame({super.key, required this.updates, required this.child});
  final WebUpdate updates;
  final Widget child;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: updates,
    child: child,
    builder: (context, child) => _UnderBand(
      band: updates.offered
          ? _Band(
              text: tr('pwa.updateReady'),
              actions: [
                AppButton(
                  key: const ValueKey('web-update-reload'),
                  label: tr('pwa.reload'),
                  primary: true,
                  small: true,
                  onPressed: () => unawaited(updates.reload()),
                ),
              ],
            )
          : const SizedBox.shrink(),
      banded: updates.offered,
      child: child!,
    ),
  );
}

/// The screens under a band.
class _UnderBand extends StatelessWidget {
  const _UnderBand({required this.band, required this.banded, required this.child});
  final Widget band;

  /// Whether the band has something to say.
  final bool banded;
  final Widget child;

  @override
  Widget build(BuildContext context) => Column(
    // Always the same shape: the screens keep their state when the band comes and goes.
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      band,
      Expanded(
        // Under the band there is no status bar left to keep clear of.
        child: MediaQuery.removePadding(context: context, removeTop: banded, child: child),
      ),
    ],
  );
}

/// A line over the screens: what is to be said, its buttons, and for a download its progress.
class _Band extends StatelessWidget {
  const _Band({required this.text, this.actions = const [], this.below});
  final String text;
  final List<Widget> actions;
  final Widget? below;

  @override
  Widget build(BuildContext context) {
    final look = DemoLook.read(context);
    return Semantics(
      key: const ValueKey('update-banner'),
      container: true,
      liveRegion: true,
      child: Container(
        decoration: BoxDecoration(
          color: look.soft,
          border: Border(bottom: BorderSide(color: look.borderStrong)),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        child: SafeArea(
          bottom: false,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 12,
                runSpacing: 8,
                children: [
                  Text(text, key: const ValueKey('update-text'), style: bodyText(look, size: 14)),
                  if (actions.isNotEmpty) Wrap(spacing: 8, runSpacing: 8, children: actions),
                ],
              ),
              ?below,
            ],
          ),
        ),
      ),
    );
  }
}

class UpdateBanner extends StatelessWidget {
  const UpdateBanner({super.key, required this.updates});
  final UpdateController updates;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: updates,
    builder: (context, _) {
      final look = DemoLook.read(context);
      final (String text, List<Widget> actions) = switch (updates.stage) {
        UpdateStage.downloading => (
          tr('fl.update.downloading', {
            'version': updates.offered ?? '',
            'percent': ((updates.progress ?? 0) * 100).floor(),
          }),
          const [],
        ),
        UpdateStage.preparing => (
          tr('fl.update.preparing', {'version': updates.offered ?? ''}),
          const [],
        ),
        UpdateStage.waiting => (
          tr('fl.update.waiting', {'version': updates.offered ?? ''}),
          [
            AppButton(
              key: const ValueKey('update-restart'),
              label: tr('fl.update.restart'),
              primary: true,
              small: true,
              onPressed: updates.restart,
            ),
            AppButton(
              key: const ValueKey('update-cancel'),
              label: tr('common.cancel'),
              small: true,
              onPressed: updates.cancel,
            ),
          ],
        ),
        UpdateStage.restarting => (tr('fl.update.restarting'), const []),
        UpdateStage.idle || UpdateStage.checking => _resting(),
      };
      if (text.isEmpty) return const SizedBox.shrink();
      return _Band(
        text: text,
        actions: actions,
        below: updates.stage == UpdateStage.downloading
            ? Padding(
                padding: const EdgeInsets.only(top: 8),
                child: LinearProgressIndicator(
                  value: updates.progress,
                  color: look.accent,
                  backgroundColor: look.border,
                ),
              )
            : null,
      );
    },
  );

  /// Nothing under way: a failure to say, or a newer version to offer, or nothing.
  (String, List<Widget>) _resting() {
    Widget close() => AppButton(
      key: const ValueKey('update-close'),
      label: tr('common.close'),
      small: true,
      onPressed: updates.dismiss,
    );
    final failed = updates.failedVersion;
    if (failed != null) return (tr('fl.update.notInstalled', {'version': failed}), [close()]);
    final error = updates.error;
    final version = updates.offered;
    if (updates.updateFailed && error != null) {
      return (
        updateErrorText(error),
        [
          if (version != null)
            AppButton(
              key: const ValueKey('update-retry'),
              label: tr('fl.storage.retry'),
              primary: true,
              small: true,
              onPressed: updates.update,
            ),
          close(),
        ],
      );
    }
    if (version == null) return ('', const []);
    return (
      tr('fl.update.available', {'version': version}),
      [
        AppButton(
          key: const ValueKey('update-now'),
          label: tr('fl.update.update'),
          primary: true,
          small: true,
          onPressed: updates.update,
        ),
        AppButton(
          key: const ValueKey('update-skip'),
          label: tr('fl.update.skip'),
          small: true,
          onPressed: updates.skip,
        ),
      ],
    );
  }
}

/// Settings → App and data → Updates.
class UpdateSection extends StatelessWidget {
  const UpdateSection({super.key, required this.updates});
  final UpdateController updates;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: updates,
    builder: (context, _) {
      if (!updates.supported) return const SizedBox.shrink();
      final error = updates.error;
      final version = updates.offered;
      final checkedAt = updates.checkedAt;
      final status = updates.stage == UpdateStage.checking
          ? tr('key.checking')
          : version != null
          ? tr('fl.update.available', {'version': version})
          : updates.upToDate
          ? tr('fl.update.latest')
          : checkedAt != null
          ? tr('fl.update.checkedAt', {'date': trDateTime(checkedAt)})
          : null;
      return AppSection(
        title: tr('fl.update.title'),
        children: [
          SwitchRow(
            key: const ValueKey('update-auto'),
            label: tr('fl.update.auto'),
            lead: tr('fl.update.autoLead', {'host': updateOrigin.host}),
            value: updates.checks,
            onChanged: updates.setChecks,
          ),
          Gapped(
            gap: 8,
            children: [
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: AppButton(
                  key: const ValueKey('update-check'),
                  label: tr('fl.update.check'),
                  onPressed: updates.working || updates.stage == UpdateStage.waiting
                      ? null
                      : updates.checkNow,
                ),
              ),
              if (status != null) Lead(status, key: const ValueKey('update-status')),
              if (error != null && !updates.updateFailed)
                AppNote(updateErrorText(error), key: const ValueKey('update-error')),
            ],
          ),
        ],
      );
    },
  );
}
