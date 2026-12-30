// `egress.ask` (`tools/site-consent.ts`): a site that is not on the allow list is put to the person
// instead of refused. This file holds what is not about URLs (`egress.dart` judges those) nor about
// the handler (`approval.dart` asks): the mark of a tool that asks for sites, and one run's answers
// - one question per site at a time, a "No" kept for the run, no more questions after a few of them.
// A security boundary: every rule here has a test (test/egress_ask_test.dart) and a mutation check.

import 'dart:async';

import '../abort.dart';
import 'tool.dart';

/// The site a question is about (`ToolApprovalRequest.site`), from the validated URL.
class EgressSite {
  const EgressSite({required this.host, required this.url});

  /// The host as it is connected to.
  final String host;

  /// The full address that would be requested (no fragment).
  final String url;

  Map<String, Object?> toJson() => {'host': host, 'url': url};
}

/// What a tool that asks for sites carries (internal: `web_fetch` under `egress.ask`).
class SiteConsent {
  const SiteConsent({required this.question, required this.allow});

  /// The question a call needs, or null: the policy alone decides it (allowed, or refused without
  /// asking).
  final EgressSite? Function(Object? input) question;

  /// "Always": this host, exactly, for the agent's life; the app is told.
  final void Function(String host) allow;
}

/// Mark a tool as one that asks for sites. A copy (`AgentTool.copyWith`) does not keep the mark: it
/// refuses an unlisted site as without `ask`. Returns it.
T withSiteConsent<T extends AgentTool>(T tool, SiteConsent consent) => tool..siteConsent = consent;

SiteConsent? siteConsentOf(AgentTool? tool) =>
    tool?.siteConsent is SiteConsent ? tool!.siteConsent as SiteConsent : null;

/// What was answered for one call, for its `execute`: [granted] or [refused], never both.
class SiteVerdict {
  const SiteVerdict.granted(EgressSite this.granted) : refused = null, declined = false;
  const SiteVerdict.refused(String this.refused, {this.declined = false}) : granted = null;
  final EgressSite? granted;
  final String? refused;

  /// Refused because a person said no, now or earlier in the run.
  final bool declined;
}

final _verdicts = Expando<SiteVerdict>('siteVerdict');

/// Internal: hand [verdict] to the `execute` that is called with [options].
void markSiteVerdict(ToolCallOptions options, SiteVerdict verdict) => _verdicts[options] = verdict;

/// Internal: the verdict of a call, when it has one.
SiteVerdict? siteVerdictOf(ToolCallOptions options) => _verdicts[options];

/// How an open question ended. `nobody`: the time limit, a handler that failed. `stopped`: the
/// asking call was stopped, and a call still waiting asks for itself.
enum SiteAnswerKind { always, once, no, nobody, stopped }

class SiteAnswer {
  const SiteAnswer(this.kind, [this.refused]);
  final SiteAnswerKind kind;

  /// What the calls that waited are told (`nobody`).
  final String? refused;
}

/// One run's answers about sites, shared with the runs it starts.
class SiteRun {
  /// Hosts a person said no to: not asked again in this run.
  final Set<String> refused = {};

  /// How many times a person said no.
  int declined = 0;

  /// The questions open now, by host.
  final Map<String, ({String url, Future<SiteAnswer> done})> pending = {};
}

/// After this many "No"s a run asks about no more sites.
const maxSiteRefusals = 3;

const _carryOn = 'Continue without it, or report what is blocked.';

/// The person's decision, or the lack of one (`by`: 'person', 'no-handler', 'no-answer').
typedef SiteDecision = ({bool approved, bool remember, String? reason, String by});

/// Settle the site of one call. `verdict` is null when the call needs no question; `asked` says
/// that this call's own question was shown, so its answer is the answer to the call too.
///
/// [wait] stops the call's time limits while it waits for another call's question; [ask] puts the
/// question to the person and throws only when the run was stopped.
Future<({SiteVerdict? verdict, bool asked})> settleSite({
  required SiteRun run,
  required SiteConsent consent,
  required Object? input,
  AbortSignal? signal,
  void Function() Function()? wait,
  required Future<SiteDecision> Function(EgressSite site) ask,
}) async {
  while (true) {
    signal?.throwIfAborted();
    final site = consent.question(input);
    if (site == null) return (verdict: null, asked: false);
    final host = site.host;
    ({SiteVerdict? verdict, bool asked}) refuse(
      String message, {
      required bool asked,
      bool declined = false,
    }) => (verdict: SiteVerdict.refused(message, declined: declined), asked: asked);
    if (run.refused.contains(host)) {
      return refuse(
        'egress denied: the person already declined $host in this run. Do not retry it. $_carryOn',
        asked: false,
        declined: true,
      );
    }
    // One question per site at a time: the calls of the same address share its answer, a call of
    // another address of the site asks about its own once "Once" was answered.
    final open = run.pending[host];
    if (open != null) {
      final resume = wait?.call();
      final SiteAnswer answer;
      try {
        answer = await raceAbort(open.done, signal);
      } finally {
        resume?.call();
      }
      if (answer.kind == SiteAnswerKind.once && open.url == site.url) {
        return (verdict: SiteVerdict.granted(site), asked: false);
      }
      if (answer.kind == SiteAnswerKind.nobody) return refuse(answer.refused!, asked: false);
      continue;
    }
    if (run.declined >= maxSiteRefusals) {
      return refuse(
        'egress denied: $host is not on the allow list, and the person declined ${run.declined} sites in this run: no more are asked about. $_carryOn',
        asked: false,
      );
    }
    final settle = Completer<SiteAnswer>();
    run.pending[host] = (url: site.url, done: settle.future);
    var answer = const SiteAnswer(SiteAnswerKind.stopped);
    try {
      final decision = await ask(site);
      if (decision.approved) {
        if (decision.remember) consent.allow(host);
        answer = SiteAnswer(decision.remember ? SiteAnswerKind.always : SiteAnswerKind.once);
        return (verdict: SiteVerdict.granted(site), asked: true);
      }
      final why = (decision.reason?.isNotEmpty ?? false) ? ': ${decision.reason}' : '';
      if (decision.by == 'person') {
        run.refused.add(host);
        run.declined += 1;
        answer = const SiteAnswer(SiteAnswerKind.no);
        return refuse(
          'egress denied: the person declined $host$why. Do not retry this address in this run. $_carryOn',
          asked: true,
          declined: true,
        );
      }
      final message = decision.by == 'no-handler'
          ? 'egress denied: $host is not on the allow list, and there is nobody to ask. $_carryOn'
          : 'egress denied: $host is not on the allow list, and the question about it got no answer$why. $_carryOn';
      answer = SiteAnswer(SiteAnswerKind.nobody, message);
      return refuse(message, asked: true);
    } finally {
      run.pending.remove(host);
      settle.complete(answer);
    }
  }
}
