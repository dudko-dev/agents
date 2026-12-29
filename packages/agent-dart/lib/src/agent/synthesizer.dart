// The answering stage (`agent/synthesizer.ts`): the final answer, streamed as `final.text-delta`
// (thoughts as `final.reasoning-delta`). Plain text only: a reply that drifts into JSON is never
// shown; inline <think> blocks are held back. A call the default cap cut off while the model
// reasoned, before anything was shown, is made once more without the cap. Nothing usable gives
// `text: ''` and the reason in `empty` - never a stock sentence.

import '../events.dart';
import '../llm/generate.dart';
import '../llm/model.dart';
import '../loop_types.dart';
import '../parse.dart';
import '../prompts.dart';
import '../skills.dart';
import 'internal.dart';

class SynthesizedAnswer {
  const SynthesizedAnswer({required this.text, required this.usage, this.empty});
  final String text;
  final Usage usage;
  final String? empty;
}

Future<SynthesizedAnswer> synthesizeAnswer(
  AgentContext ctx,
  String goal,
  List<String> done, {
  List<String> findings = const [],
  bool direct = false,
  String? effects,
}) async {
  final state = await ctx.state();
  final parts = ctx.prompts.synthesizer!(
    SynthesizerPromptContext(
      pageContext: pageContextOf(ctx),
      goal: goal,
      attachments: ctx.attachmentsNote,
      sandbox: ctx.sandbox?.synthesizer,
      state: state,
      done: done,
      findings: findings,
      updates: ctx.userUpdates?.call(),
      updatesShared: ctx.updatesShared,
      direct: direct,
      history: direct ? ctx.historyMessages : null,
      effects: effects,
      activeSkills: ctx.activeSkills?.call().isNotEmpty == true
          ? renderActiveSkills(ctx.activeSkills!())
          : null,
    ),
  );
  final first = await _streamAnswer(ctx, parts);
  var last = first;
  var usage = first.usage;
  if (cutWhileReasoning(
        ctx,
        'synthesizer',
        first.finishReason,
        first.usage,
        first.reasoned || !first.shown,
      ) &&
      !first.shown) {
    final message =
        "${first.cut ?? "[synthesizer] the model's output was cut off"} - the model spent ${first.usage.reasoningTokens} of them reasoning: repeating the call without the default cap";
    ctx.log.warn(message);
    ctx.emit(RetryEvent(Phase.synthesize, 1, message));
    last = await _streamAnswer(ctx, parts);
    usage = usage + last.usage;
  } else if (first.cut != null) {
    ctx.log.warn(first.cut!);
  }
  final text = parsePlainText(last.text);
  return SynthesizedAnswer(
    text: text,
    usage: usage,
    empty: text.isNotEmpty
        ? null
        : (last.cut ??
              '[synthesizer] the model returned no text (finish reason: ${last.finishReason ?? 'unknown'})'),
  );
}

final _thinkClose = RegExp(r'</think(?:ing)?>', caseSensitive: false);
final _thinkOpenLead = RegExp(r'^<think(?:ing)?>', caseSensitive: false);

Future<({String text, Usage usage, String? finishReason, String? cut, bool shown, bool reasoned})>
_streamAnswer(AgentContext ctx, PromptParts parts) async {
  final call = stageCall(ctx, 'synthesizer', parts.system);
  var text = '';
  var shown = false;
  var reasoned = false;
  void show(String delta) {
    shown = true;
    ctx.emit(FinalTextDeltaEvent(delta));
  }

  var verdict = 'unknown';
  String? finishReason;
  var usage = Usage.empty;
  try {
    await for (final part in stream(
      ctx.synthesizerModel,
      call.generateOptions(
        prompt: promptFor(ctx, parts.prompt).prompt,
        messages: promptFor(ctx, parts.prompt).messages,
        temperature: ctx.config.temperature,
        signal: ctx.signal,
        timeoutMs: ctx.config.chatTimeoutMs,
      ),
    )) {
      switch (part) {
        case ReasoningDeltaPart(text: final t):
          if (t.isNotEmpty) {
            reasoned = true;
            ctx.emit(FinalReasoningDeltaEvent(t));
          }
        case FinishPart():
          finishReason = part.finishReason;
          usage = part.usage;
        case TextDeltaPart(text: final delta):
          text += delta;
          if (verdict == 'unknown') {
            final lead = text.trimLeft();
            if (lead.isEmpty) continue;
            final close = _thinkClose.firstMatch(text);
            if (_thinkOpenLead.hasMatch(lead) && close == null) continue;
            final visible = close != null ? text.substring(close.end).trimLeft() : text;
            if (visible.isEmpty) continue;
            verdict = looksLikeJson(visible) ? 'suppress' : 'emit';
            if (verdict == 'emit') show(visible);
          } else if (verdict == 'emit') {
            show(delta);
          }
        default:
          break;
      }
    }
  } catch (err) {
    throw imageRefusal(ctx, err, ctx.synthesizerModel) ??
        contextOverflowOf(err, ctx.synthesizerModel) ??
        err;
  }
  return (
    text: text,
    usage: usage,
    finishReason: finishReason,
    cut: capNotice(ctx, 'synthesizer', finishReason),
    shown: shown,
    reasoned: reasoned,
  );
}
