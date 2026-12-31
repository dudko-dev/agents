// A reader of spoken replies to approvals (`VoiceApprovalOptions.read`) that asks the chat's quick
// model: a port of agent-web-ui's `voice/reply-question.ts`.

import 'dart:convert' show jsonEncode;

import 'package:dudko_agent/dudko_agent.dart' show ClosedQuestion, DecisionOption;

import '../../controller/controller.dart' show AgentController;
import 'approvals.dart';

/// The reply is data. The choices are the verdicts of [ReadApprovalReply].
ClosedQuestion approvalReplyQuestion({
  required String question,
  required String reply,
}) => ClosedQuestion(
  question:
      'A voice assistant asked the person for permission and heard the words below. Are they the answer, and which one? The microphone hears everybody near it: the words may be said to somebody else, also when there is a "yes" or a "no" in them.',
  options: const [
    DecisionOption(id: 'allow', description: 'A clear yes to exactly this question.'),
    DecisionOption(
      id: 'deny',
      description: 'A no, a "wait", a "stop", or a wish to change what was asked about.',
    ),
    DecisionOption(
      id: 'unclear',
      description: 'Said to the assistant, but neither a clear yes nor a no.',
    ),
    DecisionOption(
      id: 'none',
      description: 'No answer: said to somebody else, or about something else altogether.',
    ),
  ],
  context:
      'The question (JSON): ${jsonEncode(question)}\nThe words heard (JSON): ${jsonEncode(reply)}',
);

/// `VoiceApprovalOptions(read: createApprovalReader(chat))`.
ReadApprovalReply createApprovalReader(AgentController chat) =>
    ({required question, required reply, required signal}) async => switch (await chat.decide(
      approvalReplyQuestion(question: question, reply: reply),
      signal: signal,
    )) {
      'allow' => VoiceApprovalVerdict.allow,
      'deny' => VoiceApprovalVerdict.deny,
      'none' => VoiceApprovalVerdict.none,
      _ => VoiceApprovalVerdict.unclear,
    };
