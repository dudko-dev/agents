// Anthropic's preserved thinking, kept valid inside one tool loop (`llm/preserved-thinking.ts`).
//
// A thinking block's `signature` binds it to the conversation that produced it: the system
// prompt, the tools and every message before it. Sent back after any of those changed, the block
// is refused - the whole request is a 400 ("Invalid `signature` in `thinking` block"). A tool
// loop edits its own history between rounds: stale tool results become stubs (context editing),
// the active tools grow (find_tools). Each such edit made every later round of the step fail.
//
// This port's Anthropic provider asks for thinking in the MANUAL mode only
// (`thinking: { type: 'enabled', budget_tokens }`). There the API also requires the turn a
// request continues to START with its thinking block, so a block can never be dropped - and the
// history before it must never change. The TypeScript cores' rule for that mode is the one
// ported: a loop that holds signed thinking makes no edits at all - no stubs, the tools as they
// were when the first signed block was made - until the step ends. (Their second rule, dropping
// the signed blocks an edit invalidated, is for adaptive thinking, which this port does not
// send.) Reasoning of other providers is not signed against the prefix and is never held back:
// Gemini's thought signatures ride on the tool calls.

import 'model.dart';

/// A reasoning part that carries a signature the provider checks against the conversation.
bool isSignedReasoningPart(ContentPart part) => part is ReasoningPart && part.signature != null;

/// Does this history hold signed thinking? From then on a tool loop is append-only.
bool hasSignedReasoning(List<ModelMessage> messages) =>
    messages.any((m) => m.role == 'assistant' && m.content.any(isSignedReasoningPart));
