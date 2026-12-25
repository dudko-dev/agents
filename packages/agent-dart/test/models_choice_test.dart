// The app's own tests of the model choice (`apps/app/tests/{tiers,roles,quick,fitness}.test.ts`),
// ported on the same recorded listings, plus the host's switches (`ModelChoiceConfig`).

import 'dart:convert';
import 'dart:io';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:test/test.dart';

final _golden =
    jsonDecode(File('test/fixtures/models/golden.json').readAsStringSync()) as Map<String, Object?>;

List<ModelInfo> listingOf(String provider) => [
  for (final m in (_golden['listings']! as Map)[provider] as List) ModelInfo.fromJson(m)!,
];

List<ProviderListing> listingsOf(List<String> ids) => [
  for (final p in ids) (provider: p, models: listingOf(p)),
];

List<String> ids(RolePicks p) => [for (final t in tiers) p[t].key];

ModelInfo model(String id, {bool tools = true}) => ModelInfo(id: id, label: id, tools: tools);

void main() {
  group('picks per provider', () {
    test('Google: Gemini 4 Carbon / Neon / Hydrogen; the window of the three', () {
      final picks = pickTiers('google', listingOf('google'))!;
      expect(
        [for (final t in tiers) picks[t].model.id],
        ['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen'],
      );
      expect(runWindow(picks), 1048576);
    });
    test('Anthropic: newest Opus, Sonnet, Haiku; Fable never on its own', () {
      final picks = pickTiers('anthropic', listingOf('anthropic'))!;
      expect(
        [for (final t in tiers) picks[t].model.id],
        ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'],
      );
      expect(runWindow(picks), 200000);
    });
    test('OpenAI: GPT-6 Astra / Sol / Luna', () {
      final picks = pickTiers('openai', listingOf('openai'))!;
      expect(
        [for (final t in tiers) picks[t].model.id],
        ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna'],
      );
    });
    test('OpenAI, December 2026: 6.3 Astra / 6.2 Sol / Luna; Terra Balanced only without Sol', () {
      final listing = [
        for (final id in ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']) model(id),
      ];
      final picks = pickTiers('openai', listing)!;
      expect(
        [for (final t in tiers) picks[t].model.id],
        ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-luna'],
      );
      final noSol = pickTiers('openai', [
        for (final m in listing)
          if (m.id != 'gpt-6.2-sol') m,
      ])!;
      expect(
        [for (final t in tiers) noSol[t].model.id],
        ['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
      );
    });
    test("Anthropic's window: Haiku 5.5 has 1M", () {
      expect(anthropicWindow('claude-haiku-5-5'), 1000000);
      expect(anthropicWindow('claude-haiku-4-5'), 200000);
    });
    test('OpenRouter: the cheapest light one, said as cheapest', () {
      final picks = pickTiers('openrouter', listingOf('openrouter'))!;
      expect(
        [for (final t in tiers) picks[t].model.id],
        ['anthropic/claude-opus-5.5', 'google/gemini-3.8-flash', 'meta-llama/llama-4-scout'],
      );
      expect(picks.cheap.reason.code, 'cheapest');
    });
    test('the same listing gives the same picks, in any order', () {
      final list = listingOf('openrouter');
      final a = pickTiers('openrouter', list)!;
      final b = pickTiers('openrouter', list.reversed.toList())!;
      expect([for (final t in tiers) b[t].model.id], [for (final t in tiers) a[t].model.id]);
    });
  });

  group('fewer models', () {
    test('three different models whenever there are three: the nearest fills a tier', () {
      final picks = pickTiers('anthropic', [
        model('claude-sonnet-5-5'),
        model('claude-sonnet-4-5-20250929'),
        model('claude-3-7-sonnet-20250219'),
      ])!;
      expect(picks.distinct, 3);
      expect(picks.medium.model.id, 'claude-sonnet-5-5');
      expect(picks.smart.reason.code, 'nearest');
    });
    test('two models: one plays two roles, and says whose', () {
      final picks = pickTiers('anthropic', [model('claude-opus-5-5'), model('claude-sonnet-5-5')])!;
      expect(picks.distinct, 2);
      expect(picks.cheap.model.id, 'claude-sonnet-5-5');
      expect(picks.cheap.reason, const PickReason('reused', of: 'medium'));
    });
    test('one model: the only one, in every role', () {
      final picks = pickTiers('anthropic', [model('claude-haiku-4-5')])!;
      expect(picks.distinct, 1);
      expect(picks.smart.reason, const PickReason('only'));
    });
    test('nothing that can drive the agent: no picks', () {
      expect(pickTiers('openai', [model('whisper-1'), model('text-embedding-3-large')]), isNull);
      expect(pickTiers('anthropic', [model('claude-fable-5-1')]), isNull, reason: 'premium only');
    });
    test('on this device one model plays every role', () {
      final picks = pickTiers('device', listingOf('device'))!;
      expect(picks.distinct, 1);
      expect(picks.cheap.reason, const PickReason('reused', of: 'smart'));
    });
    test('a listing is read again after seven days', () {
      expect(isStale(1000, 1000 + listingMaxAgeMs - 1), isFalse);
      expect(isStale(1000, 1000 + listingMaxAgeMs), isTrue);
    });
  });

  group('Auto across providers', () {
    test('one provider: exactly its own picks', () {
      for (final p in ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi']) {
        expect(ids(acrossPicks(listingsOf([p]))!), ids(providerPicks(p, listingOf(p))!), reason: p);
      }
    });
    test('Gemini 4 against every other cloud provider: Carbon Smart, cheaper roles cheaper', () {
      final picks = acrossPicks(listingsOf(['google', 'anthropic', 'openai', 'deepseek', 'kimi']))!;
      expect(ids(picks), [
        'google|gemini-4-carbon',
        'openai|gpt-6.1-sol',
        'deepseek|deepseek-flash',
      ]);
      final reversed = acrossPicks(
        listingsOf(['kimi', 'deepseek', 'openai', 'anthropic', 'google']),
      )!;
      expect(ids(reversed), ids(picks), reason: 'the order of the listings changes nothing');
    });
    test('a reason never points at a role of that provider alone', () {
      for (final other in ['google', 'anthropic', 'openai', 'kimi', 'qwen']) {
        final picks = acrossPicks(listingsOf([other, 'deepseek']))!;
        for (final t in ['smart', 'medium', 'cheap']) {
          expect(picks[t].reason.across!.code, isNot('reused'), reason: '$other $t');
        }
      }
    });
    test("a vendor's own API before a reseller of the same family", () {
      expect(acrossPicks(listingsOf(['openrouter', 'anthropic']))!.smart.provider, 'anthropic');
    });
    test('Fast: the cheapest capable model, not the best', () {
      final picks = acrossPicks(listingsOf(['anthropic', 'deepseek']))!;
      expect(picks.cheap.provider, 'deepseek');
      expect(picks.smart.provider, 'anthropic');
    });
    test('a small window is a candidate only when no other is', () {
      final lite = listingOf('google').firstWhere((m) => m.id == 'gemini-3.5-flash-lite');
      const haiku = ModelInfo(
        id: 'claude-haiku-4-5',
        label: 'Haiku',
        tools: true,
        contextWindow: 200000,
      );
      List<Candidate> of(int window) => [
        (
          provider: 'google',
          pick: TierPick(lite.copyWith(contextWindow: window), const PickReason('only')),
        ),
        (provider: 'anthropic', pick: const TierPick(haiku, PickReason('only'))),
      ];
      expect(rankAcross('cheap', of(1048576)).first.pick.model.id, lite.id);
      expect(rankAcross('cheap', of(32000)).first.pick.model.id, 'claude-haiku-4-5');
    });
    test('a model known to read images goes first (Smart)', () {
      final ranked = rankAcross('smart', [
        (
          provider: 'deepseek',
          pick: const TierPick(
            ModelInfo(
              id: 'deepseek-v4-pro',
              label: 'x',
              tools: true,
              contextWindow: 1000000,
              vision: false,
            ),
            PickReason('only'),
          ),
        ),
        (
          provider: 'qwen',
          pick: const TierPick(
            ModelInfo(
              id: 'qwen4-max',
              label: 'x',
              tools: true,
              contextWindow: 1000000,
              vision: true,
            ),
            PickReason('only'),
          ),
        ),
      ]);
      expect(ranked.first.provider, 'qwen');
    });
    test('a model of no family: its kind and its listed price', () {
      const unknown = ModelInfo(
        id: 'acme/model-x',
        label: 'X',
        tools: true,
        price: (input: 0.2, output: 0.4),
      );
      expect(classesOf('openrouter', unknown), (quality: 2, cost: 1));
      expect(classesOf('openrouter', model('acme/model-x')).cost, 3);
    });
    test("Smart never on the person's own server while a cloud model is there", () {
      final picks = acrossPicks(listingsOf(['local:native', 'deepseek']))!;
      expect(picks.smart.provider, 'deepseek');
    });
  });

  group('the roles: Auto with the choices on top', () {
    const connected = ['google', 'anthropic'];
    final listings = listingsOf(['google', 'anthropic']);
    test('a role of another provider; the rest stay Auto', () {
      final r = resolveRoles(
        operator: 'google',
        connected: connected,
        listings: listings,
        choices: {'smart': (provider: 'anthropic', id: 'claude-opus-5-5')},
      );
      expect(r.picks!.smart.key, 'anthropic|claude-opus-5-5');
      expect(r.picks!.smart.reason.code, 'override');
      expect(r.picks!.medium.provider, 'google');
      expect(r.fallbacks, isEmpty);
    });
    test('a provider disconnected: Auto for its role, and why', () {
      final r = resolveRoles(
        operator: 'google',
        connected: ['google'],
        listings: listings,
        choices: {'smart': (provider: 'anthropic', id: 'claude-opus-5-5')},
      );
      expect(r.picks!.smart.provider, 'google');
      expect(r.fallbacks.single.why, 'disconnected');
    });
    test('a model that left the listing, or the same id under another provider: gone', () {
      for (final choice in [
        (provider: 'anthropic', id: 'claude-retired-1'),
        (provider: 'google', id: 'claude-opus-5-5'),
      ]) {
        final r = resolveRoles(
          operator: 'google',
          connected: connected,
          listings: listings,
          choices: {'smart': choice},
        );
        expect(r.picks!.smart.model.id, 'gemini-4-carbon');
        expect(r.fallbacks.single.why, 'gone');
      }
    });
    test('a premium model can be chosen by hand', () {
      final r = resolveRoles(
        operator: 'anthropic',
        connected: ['anthropic'],
        listings: listingsOf(['anthropic']),
        choices: {'smart': (provider: 'anthropic', id: 'claude-fable-5-1')},
      );
      expect(r.picks!.smart.model.id, 'claude-fable-5-1');
    });
    test('across under the choices; off with one provider', () {
      final across = resolveRoles(
        operator: 'anthropic',
        connected: connected,
        listings: listings,
        across: true,
      );
      expect(across.picks!.smart.provider, 'google');
      final plain = resolveRoles(operator: 'anthropic', connected: connected, listings: listings);
      expect(
        [for (final t in tiers) plain.picks![t].provider],
        ['anthropic', 'anthropic', 'anthropic'],
      );
      expect(acrossOn(null, 1), isFalse);
      expect(acrossOn(true, 1), isFalse);
      expect(acrossOn(null, 2), isTrue);
      expect(acrossOn(false, 2), isFalse);
    });
    test('only what is connected counts', () {
      final r = resolveRoles(
        operator: 'google',
        connected: ['google', 'deepseek'],
        listings: listingsOf(['google', 'anthropic', 'deepseek']),
        across: true,
      );
      for (final t in tiers) {
        expect(r.picks![t].provider, isNot('anthropic'));
      }
    });
    test('no listing yet and no choice: no picks', () {
      expect(resolveRoles(operator: 'google', connected: connected, listings: []).picks, isNull);
    });
    test("a provider's screen: its own pick, the role's model elsewhere, the select", () {
      final choices = {
        'smart': (provider: 'anthropic', id: 'claude-opus-5-5'),
        'medium': (provider: 'anthropic', id: 'claude-sonnet-5-5'),
      };
      final r = resolveRoles(
        operator: 'google',
        connected: connected,
        listings: listings,
        choices: choices,
        across: true,
      );
      final own = pickTiers('google', listingOf('google'))!;
      final rows = providerRoles(provider: 'google', picks: r.picks!, choices: choices, own: own);
      expect(rows[0].model!.model.id, own.smart.model.id);
      expect(rows[0].elsewhere!.key, 'anthropic|claude-opus-5-5');
      expect(rows[0].select.kind, 'elsewhere');
      expect(rows[2].elsewhere, isNull);
      expect(rows[2].select.kind, 'auto');
      expect(rows[2].model!.reason.code, 'across');
      final chosen = providerRoles(
        provider: 'google',
        picks: resolveRoles(
          operator: 'google',
          connected: connected,
          listings: listings,
          choices: {'smart': (provider: 'google', id: 'gemini-2.5-pro')},
        ).picks!,
        choices: {'smart': (provider: 'google', id: 'gemini-2.5-pro')},
        own: own,
      );
      expect(chosen[0].select, (kind: 'model', id: 'gemini-2.5-pro'));
      expect(offeredModels('deepseek', listings), isEmpty);
      expect(
        [for (final m in offeredModels('google', listings)) m.id],
        [for (final m in eligibleModels('google', listingOf('google'))) m.id],
      );
    });
  });

  group('what a run of these roles can do', () {
    RolePick pick(String p, ModelInfo m) => RolePick(m, const PickReason('override'), p);
    test('the smallest window; images only when all three read them; prompted when one must', () {
      final facts = runFacts(
        RolePicks(
          pick(
            'anthropic',
            const ModelInfo(id: 'a', label: 'a', tools: true, contextWindow: 1000000, vision: true),
          ),
          pick(
            'google',
            const ModelInfo(id: 'b', label: 'b', tools: true, contextWindow: 1048576, vision: true),
          ),
          pick(
            'local:x',
            const ModelInfo(id: 'c', label: 'c', tools: false, contextWindow: 200000),
          ),
        ),
      );
      expect(facts.window, 200000);
      expect(facts.images, isNull);
      expect(facts.prompted, isTrue);
      expect(
        readsImages(const [ModelInfo(id: 'x', label: 'x', tools: true, vision: false)]),
        isFalse,
      );
    });
    test('DeepSeek Pro does not read images: a mix with it says false', () {
      final r = resolveRoles(
        operator: 'qwen',
        connected: ['qwen', 'deepseek'],
        listings: listingsOf(['qwen', 'deepseek']),
        choices: {'smart': (provider: 'deepseek', id: 'deepseek-v4-pro')},
      );
      expect(runFacts(r.picks!).images, isFalse);
      final qwen = resolveRoles(
        operator: 'qwen',
        connected: ['qwen'],
        listings: listingsOf(['qwen']),
      );
      expect(runFacts(qwen.picks!).images, isTrue);
      expect(runFacts(qwen.picks!).prompted, isFalse);
    });
  });

  group('one model for everything, the menu', () {
    final listings = listingsOf(['google', 'anthropic']);
    final auto = providerPicks('google', listingOf('google'))!;
    final eligible = eligibleModels('google', listingOf('google'));
    test('a chosen model plays all three roles; one that is gone falls back to Auto', () {
      final one = singleRolePicks(listings, (provider: 'google', id: auto.cheap.model.id))!;
      expect(one.distinct, 1);
      expect(singleRolePicks(listings, (provider: 'google', id: 'claude-opus-5-5')), isNull);
      final back = effectivePicks(
        auto,
        singleRolePicks(listings, (provider: 'google', id: 'gone')),
      );
      expect(back.picks, same(auto));
      expect(back.single, isNull);
      final chosen = effectivePicks(auto, one);
      expect(chosen.single, (provider: 'google', id: auto.cheap.model.id));
    });
    test('the picks first with their roles, then the rest, capped', () {
      final q = quickModels('google', auto, eligible, null);
      expect([for (final m in q.models.take(3)) ...m.tiers], ['smart', 'medium', 'cheap']);
      expect(q.models.length, lessThanOrEqualTo(quickLimit));
      expect(q.models.length + q.more, eligible.length);
    });
    test('the chosen model right after the picks', () {
      final shown = {
        for (final m in quickModels('google', auto, eligible, null).models) m.model.id,
      };
      final hidden = eligible.where((m) => !shown.contains(m.id)).last;
      final q = quickModels('google', auto, eligible, (provider: 'google', id: hidden.id));
      expect(q.models[3].model.id, hidden.id);
    });
    test('the menu: Auto, across (only with several, only when offered), sections, All', () {
      final providers = [
        for (final l in listings)
          (provider: l.provider, eligible: eligibleModels(l.provider, l.models)),
      ];
      final rows = menuRows(providers: providers, picks: auto);
      expect([rows[0].kind, rows[1].kind, rows.last.kind], ['auto', 'across', 'all']);
      expect(menuRows(providers: providers, picks: auto, across: false)[1].kind, 'model');
      expect(
        menuRows(providers: providers.sublist(0, 1), picks: auto).any((r) => r.kind == 'across'),
        isFalse,
      );
    });
    test("the menu's ids", () {
      expect(quickModelId(null), 'model:');
      expect(
        quickModelId((provider: 'google', id: 'gemini-3.8-flash')),
        'model:google|gemini-3.8-flash',
      );
      expect(parseQuickId('model:')?.kind, 'auto');
      expect(parseQuickId('auto:across')?.kind, 'across');
      expect(parseQuickId('all')?.kind, 'all');
      expect(parseQuickId('model:openrouter|meta-llama/llama-4-scout:free')?.choice, (
        provider: 'openrouter',
        id: 'meta-llama/llama-4-scout:free',
      ));
      for (final bad in ['model:evil|x', 'model:google|', 'model:|x', 'provider:google', 'x']) {
        expect(parseQuickId(bad), isNull, reason: bad);
      }
    });
  });

  group('fitness', () {
    test('the size an id names', () {
      expect(parameterSizeOf('gemma-3-1b-it'), 1);
      expect(parameterSizeOf('qwen2.5:0.5b'), 0.5);
      expect(parameterSizeOf('gemma-3-270m'), 0.27);
      expect(parameterSizeOf('qwen3-30b-a3b'), 30);
      expect(parameterSizeOf('mixtral-8x7b'), isNull);
      expect(parameterSizeOf('gemma-3n-e2b-it'), isNull);
    });
    test('the small ones under "Show all models", with why; a chosen one stays', () {
      final gateway = listingOf('local:gateway');
      final list = chatList('local:gateway', gateway);
      expect(list.every((r) => r.reason == null), isTrue);
      final all = chatList('local:gateway', gateway, showAll: true);
      expect(all.where((r) => r.reason == 'too-small'), isNotEmpty);
      final small = all.firstWhere((r) => r.reason == 'too-small').model.id;
      expect(
        chatList('local:gateway', gateway, keep: [small]).any((r) => r.model.id == small),
        isTrue,
      );
      expect(hiddenModels('local:gateway', gateway).every((h) => h.reason != 'not-chat'), isTrue);
    });
    test('this device is not filtered', () {
      for (final m in listingOf('device')) {
        expect(unfitReason('device', m), isNull);
      }
    });
  });

  group("the host's switches", () {
    test('nothing is enabled by default: no picks', () {
      const config = ModelChoiceConfig();
      final r = config.resolve(
        operator: 'google',
        connected: ['google', 'anthropic'],
        listings: listingsOf(['google', 'anthropic']),
      );
      expect(r.picks, isNull);
    });
    test('a provider not enabled is never picked; a choice of it falls back', () {
      const config = ModelChoiceConfig(providers: {'google'});
      final r = config.resolve(
        operator: 'google',
        connected: ['google', 'anthropic'],
        listings: listingsOf(['google', 'anthropic']),
        choices: {'smart': (provider: 'anthropic', id: 'claude-opus-5-5')},
      );
      expect(r.picks!.smart.provider, 'google');
      expect(r.fallbacks.single.why, 'disconnected');
    });
    test('Auto across providers is opt-in', () {
      final listings = listingsOf(['google', 'anthropic']);
      const off = ModelChoiceConfig(providers: {'google', 'anthropic'});
      const on = ModelChoiceConfig(providers: {'google', 'anthropic'}, autoAcross: true);
      final a = off.resolve(
        operator: 'anthropic',
        connected: ['google', 'anthropic'],
        listings: listings,
      );
      final b = on.resolve(
        operator: 'anthropic',
        connected: ['google', 'anthropic'],
        listings: listings,
      );
      expect(a.picks!.smart.provider, 'anthropic');
      expect(b.picks!.smart.provider, 'google');
      final person = on.resolve(
        operator: 'anthropic',
        connected: ['google', 'anthropic'],
        listings: listings,
        acrossSetting: false,
      );
      expect(person.picks!.smart.provider, 'anthropic', reason: "the person's switch off");
    });
    test("'local' enables every server", () {
      const config = ModelChoiceConfig(providers: {'local'});
      expect(config.isEnabled('local:main'), isTrue);
      expect(config.isEnabled('google'), isFalse);
    });
  });
}
