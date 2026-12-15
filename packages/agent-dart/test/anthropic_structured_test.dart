// Anthropic's structured output and forced tool use per model family
// (`providers/anthropic_structured.dart`, a port of `@ai-sdk/anthropic` 4.0.115): the request body
// `AnthropicModel` sends and how its answer is read - no provider is called.

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent/src/agent/schemas.dart';
import 'package:dudko_agent/src/agent/triage.dart' show triageSchema, triageGraphSchema;
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:test/test.dart';

const schema = <String, Object?>{
  'type': 'object',
  'properties': {
    'a': {'type': 'integer', 'minimum': 1},
  },
  'required': ['a'],
};

Map<String, Object?> body(
  String modelId, {
  Map<String, Object?>? responseSchema = schema,
  String? reasoning,
  List<ToolSpec>? tools,
  String? toolChoice,
  ProviderOptionsMap? providerOptions,
}) => AnthropicModel(modelId: modelId).requestBody(
  ModelCallOptions(
    messages: [ModelMessage.user('x')],
    responseFormat: responseSchema == null ? null : JsonResponseFormat(schema: responseSchema),
    reasoning: reasoning,
    tools: tools,
    toolChoice: toolChoice,
    maxOutputTokens: 100,
    providerOptions: providerOptions,
  ),
  stream: false,
);

Object? formatOf(Map<String, Object?> b) => (b['output_config'] as Map?)?['format'];
List<Object?> toolNames(Map<String, Object?> b) => [
  for (final t in (b['tools'] as List?) ?? const []) (t as Map)['name'],
];

const lookup = ToolSpec(name: 'lookup', description: 'Look up', inputSchema: {'type': 'object'});
const other = ToolSpec(name: 'other', description: 'Other', inputSchema: {'type': 'object'});

const nativeFormat = {
  'type': 'json_schema',
  'schema': {
    'type': 'object',
    'properties': {
      'a': {'type': 'integer', 'description': 'minimum: 1.'},
    },
    'additionalProperties': false,
    'required': ['a'],
  },
};

void main() {
  group('structured output', () {
    test('a model with native output: output_config.format, no json tool, no tool_choice', () {
      for (final id in [
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'claude-fable-5-2',
        'claude-fable-5-1',
        'claude-haiku-5-5',
        'claude-opus-5',
        'claude-opus-4-7',
        'claude-sonnet-4-6',
        'claude-haiku-4-5',
        'claude-opus-4-1',
        'claude-x',
      ]) {
        final b = body(id);
        expect(formatOf(b), nativeFormat, reason: id);
        expect(b.containsKey('tools'), isFalse, reason: id);
        expect(b.containsKey('tool_choice'), isFalse, reason: id);
      }
    });

    test('next to an effort: one output_config with both', () {
      final b = body('claude-opus-5-5', reasoning: 'high');
      expect(b['output_config'], {'effort': 'high', 'format': nativeFormat});
    });

    test('a model without native output: the json tool, forced with any (no parallel use)', () {
      for (final id in [
        'claude-sonnet-4-0',
        'claude-opus-4-20250514',
        'claude-3-haiku-20240307',
        'c',
      ]) {
        final b = body(id);
        expect(b.containsKey('output_config'), isFalse, reason: id);
        expect(toolNames(b), ['json'], reason: id);
        expect(b['tool_choice'], {'type': 'any', 'disable_parallel_tool_use': true}, reason: id);
      }
    });

    test('a schema native output would lose (an open object): the json tool', () {
      const open = {
        'type': 'object',
        'properties': {
          'map': {'type': 'object'},
        },
        'required': ['map'],
      };
      final b = body('claude-haiku-5-5', responseSchema: open);
      expect(toolNames(b), ['json']);
      expect(b['tool_choice'], {'type': 'any', 'disable_parallel_tool_use': true});
    });

    test('... and on a model that refuses forced tool use: the json tool with auto', () {
      const cyclic = {
        'type': 'object',
        'properties': {
          'node': {r'$ref': '#/definitions/node'},
        },
        'definitions': {
          'node': {
            'type': 'object',
            'properties': {
              'children': {
                'type': 'array',
                'items': {r'$ref': '#/definitions/node'},
              },
            },
          },
        },
      };
      for (final id in ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2']) {
        final b = body(id, responseSchema: cyclic);
        expect(toolNames(b), ['json'], reason: id);
        expect(b['tool_choice'], {'type': 'auto', 'disable_parallel_tool_use': true}, reason: id);
        expect(formatOf(b), isNull, reason: id);
      }
    });

    test("the host's jsonTool mode: kept where forced use works, native where it is refused", () {
      final mode = {
        'anthropic': {'structuredOutputMode': 'jsonTool'},
      };
      final haiku = body('claude-haiku-5-5', providerOptions: mode);
      expect(toolNames(haiku), ['json']);
      expect(haiku.containsKey('structuredOutputMode'), isFalse);
      final opus = body('claude-opus-5-5', providerOptions: mode);
      expect(formatOf(opus), nativeFormat);
      expect(opus.containsKey('tools'), isFalse);
      // A budget refuses forced tool use too: native where the model has it.
      final budget = body(
        'claude-haiku-4-5',
        reasoning: 'medium',
        providerOptions: {
          'anthropic': {'structuredOutputMode': 'jsonTool'},
        },
      );
      expect(formatOf(budget), nativeFormat);
      // `outputFormat` forces native output even where the model is not known to have it.
      final forced = body(
        'c',
        providerOptions: {
          'anthropic': {'structuredOutputMode': 'outputFormat'},
        },
      );
      expect(formatOf(forced), nativeFormat);
    });

    test('a budget on a model without native output: the json tool with auto', () {
      final b = body('claude-sonnet-4-0', reasoning: 'medium');
      expect(toolNames(b), ['json']);
      expect(b['tool_choice'], {'type': 'auto', 'disable_parallel_tool_use': true});
    });

    test("the agent's own schemas: plan, replan and triage go native on Opus 5.5 / Sonnet 5.5 / "
        'Fable; the graph schemas (too many optional properties) take the json tool with auto', () {
      for (final s in [
        planSchema,
        tieredPlanSchema,
        replanSchema,
        triageSchema,
        triageGraphSchema,
      ]) {
        expect(supportsNativeStructuredOutputSchema(s), isTrue);
        for (final id in ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-1']) {
          final b = body(id, responseSchema: s);
          expect(formatOf(b), isNotNull, reason: id);
          expect(b.containsKey('tool_choice'), isFalse, reason: id);
        }
      }
      for (final s in [graphPlanSchema, graphEditSchema]) {
        expect(supportsNativeStructuredOutputSchema(s), isFalse);
        final opus = body('claude-opus-5-5', responseSchema: s);
        expect(toolNames(opus), ['json']);
        expect(opus['tool_choice'], {'type': 'auto', 'disable_parallel_tool_use': true});
        final haiku = body('claude-haiku-5-5', responseSchema: s);
        expect(haiku['tool_choice'], {'type': 'any', 'disable_parallel_tool_use': true});
      }
    });

    test('the answer: native output is text; the json tool\'s input is the answer', () async {
      Future<ModelResponse> answer(String id, Map<String, Object?> reply) {
        final client = MockClient((_) async => http.Response(jsonEncode(reply), 200));
        return AnthropicModel(modelId: id, client: client).doGenerate(
          ModelCallOptions(
            messages: [ModelMessage.user('x')],
            responseFormat: const JsonResponseFormat(schema: schema),
          ),
        );
      }

      final native = await answer('claude-opus-5-5', {
        'content': [
          {'type': 'text', 'text': '{"a":1}'},
        ],
        'stop_reason': 'end_turn',
      });
      expect((native.text, native.finishReason), ('{"a":1}', 'stop'));
      final tool = await answer('c', {
        'content': [
          {
            'type': 'tool_use',
            'id': 't',
            'name': 'json',
            'input': {'a': 1},
          },
        ],
        'stop_reason': 'tool_use',
      });
      expect((tool.text, tool.finishReason), ('{"a":1}', 'stop'));
      expect(tool.toolCalls, isEmpty);
    });
  });

  group('tool choice', () {
    Map<String, Object?> call(String id, String? choice, {String? reasoning}) => body(
      id,
      responseSchema: null,
      tools: const [lookup, other],
      toolChoice: choice,
      reasoning: reasoning,
    );

    test('a model that takes forced use: any / tool as asked', () {
      for (final id in [
        'claude-haiku-5-5',
        'claude-opus-5',
        'claude-fable-5',
        'claude-haiku-4-5',
      ]) {
        expect(call(id, 'required')['tool_choice'], {'type': 'any'}, reason: id);
        final named = call(id, 'lookup');
        expect(named['tool_choice'], {'type': 'tool', 'name': 'lookup'}, reason: id);
        expect(toolNames(named), ['lookup', 'other'], reason: id);
      }
    });

    test('a model that refuses it: auto; a named tool offered alone', () {
      for (final id in [
        'claude-opus-5-5',
        'claude-sonnet-5-5',
        'claude-fable-5-2',
        'claude-fable-5-1',
      ]) {
        final required = call(id, 'required');
        expect(required['tool_choice'], {'type': 'auto'}, reason: id);
        expect(toolNames(required), ['lookup', 'other'], reason: id);
        final named = call(id, 'lookup');
        expect(named['tool_choice'], {'type': 'auto'}, reason: id);
        expect(toolNames(named), ['lookup'], reason: id);
      }
    });

    test('a budget refuses forced use as well', () {
      expect(call('claude-haiku-4-5', 'required', reasoning: 'low')['tool_choice'], {
        'type': 'auto',
      });
      // Adaptive thinking does not.
      expect(call('claude-haiku-5-5', 'required', reasoning: 'low')['tool_choice'], {
        'type': 'any',
      });
    });

    test('the json tool beside tool choice none: no other tool offered; beside a named one: '
        'only that one', () {
      const open = {
        'type': 'object',
        'properties': {
          'm': {'type': 'object'},
        },
        'required': ['m'],
      };
      Map<String, Object?> withJson(String choice) => body(
        'claude-haiku-5-5',
        responseSchema: open,
        tools: const [lookup, other],
        toolChoice: choice,
      );
      expect(toolNames(withJson('none')), ['json']);
      expect(toolNames(withJson('lookup')), ['lookup', 'json']);
      expect(toolNames(withJson('auto')), ['lookup', 'other', 'json']);
    });

    test('auto / none / unset', () {
      expect(call('claude-opus-5-5', 'none')['tool_choice'], {'type': 'none'});
      expect(call('claude-opus-5-5', 'auto').containsKey('tool_choice'), isFalse);
      expect(call('claude-opus-5-5', null).containsKey('tool_choice'), isFalse);
    });
  });

  group('schemas (the SDK\'s rules)', () {
    test('supportsNativeStructuredOutputSchema: cycles, open objects, optional properties', () {
      expect(supportsNativeStructuredOutputSchema(schema), isTrue);
      // Open objects, each with named properties too.
      for (final open in [
        {'additionalProperties': true},
        {
          'additionalProperties': {'type': 'string'},
        },
        {
          'patternProperties': {
            '^x': {'type': 'string'},
          },
        },
      ]) {
        expect(
          supportsNativeStructuredOutputSchema({
            'type': 'object',
            'properties': {
              'a': {'type': 'string'},
            },
            'required': ['a'],
            ...open,
          }),
          isFalse,
          reason: '$open',
        );
      }
      expect(
        supportsNativeStructuredOutputSchema({
          'type': 'object',
          'properties': {},
          'patternProperties': {},
        }),
        isTrue,
      );
      Map<String, Object?> optional(int n) => {
        'type': 'object',
        'properties': {
          for (var i = 0; i < n; i++) 'p$i': {'type': 'string'},
        },
        'additionalProperties': false,
      };
      expect(supportsNativeStructuredOutputSchema(optional(10)), isTrue);
      expect(supportsNativeStructuredOutputSchema(optional(11)), isFalse);
      // A reference is counted at every use.
      expect(
        supportsNativeStructuredOutputSchema({
          'type': 'object',
          'properties': {
            'x': {r'$ref': '#/definitions/six'},
            'y': {r'$ref': '#/definitions/six'},
          },
          'required': ['x', 'y'],
          'definitions': {'six': optional(6)},
        }),
        isFalse,
      );
      expect(
        hasCircularSchemaReference({
          'type': 'object',
          'properties': {
            'self': {r'$ref': '#'},
          },
        }),
        isTrue,
      );
      // A `$ref` inside instance data is not a reference.
      expect(
        hasCircularSchemaReference({
          'type': 'object',
          'properties': {},
          'default': {r'$ref': '#'},
        }),
        isFalse,
      );
      expect(
        resolveSchemaPointer({
          'a': [1, 2],
        }, '#/a/1'),
        2,
      );
      expect(resolveSchemaPointer({'a/b': 3}, '#/a~1b'), 3);
      expect(resolveSchemaPointer({}, 'x'), isNull);
    });

    test(
      'sanitizeJsonSchema: objects closed, oneOf as anyOf, constraints into the description',
      () {
        expect(
          sanitizeJsonSchema({
            'type': 'object',
            'description': 'd',
            'properties': {
              'n': {'type': 'number', 'exclusiveMaximum': 5.0, 'multipleOf': 0.5},
              's': {'type': 'string', 'format': 'email', 'maxLength': 3},
              'u': {
                'oneOf': [
                  {'type': 'string', 'format': 'binary'},
                  {'type': 'null'},
                ],
              },
              'list': {
                'type': 'array',
                'items': {'type': 'string'},
                'minItems': 1,
                'uniqueItems': true,
                'maxItems': false,
              },
            },
            'required': ['n'],
            'additionalProperties': true,
            r'$defs': {
              'x': {'type': 'object', 'properties': {}},
            },
          }),
          {
            'description': 'd',
            'type': 'object',
            r'$defs': {
              'x': {'type': 'object', 'properties': {}, 'additionalProperties': false},
            },
            'properties': {
              'n': {'type': 'number', 'description': 'exclusive maximum: 5; multiple of: 0.5.'},
              's': {'type': 'string', 'format': 'email', 'description': 'max length: 3.'},
              'u': {
                'anyOf': [
                  {'type': 'string', 'description': 'format: binary.'},
                  {'type': 'null'},
                ],
              },
              'list': {
                'type': 'array',
                'items': {'type': 'string'},
                'description': 'min items: 1; unique items: true.',
              },
            },
            'additionalProperties': false,
            'required': ['n'],
          },
        );
        expect(
          sanitizeJsonSchema({
            r'$ref': '#/definitions/a',
            'description': 'dropped',
            'definitions': {
              'a': {'type': 'object', 'properties': {}},
            },
          }),
          {
            r'$ref': '#/definitions/a',
            'definitions': {
              'a': {'type': 'object', 'properties': {}, 'additionalProperties': false},
            },
          },
        );
      },
    );
  });
}
