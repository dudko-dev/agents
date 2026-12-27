// The person's Cloudflare AI Gateway, as the web app keeps it (`providers/cloudflare-gateway.ts`
// and its key form): one connection. Its address, their picture model and their choice of its
// models are kept here; the gateway's token and the Access service token are in the vault only,
// each bound to the gateway's address, and go there and nowhere else (`server_calls.dart`).

import 'dart:convert';

import 'package:dudko_agent/dudko_agent.dart';
import 'package:dudko_agent_flutter/dudko_agent_flutter.dart' show ProviderCredentialStore;
import 'package:http/http.dart' as http;

import '../settings/demo_settings.dart' show storableAddress, storableText;
import 'in_use.dart' show ModelUse;
import 'probe.dart' show gatewayUnreachableError;

/// Where the gateway's token and the Access service token are in the vault.
const gatewayTokenRef = 'cloudflare-gateway';
const gatewayAccessRef = 'cloudflare-gateway-access';

/// The provider type both are bound as.
const gatewaySecretType = gatewayProvider;

/// The header a gateway model's spec carries. Taken off before the request leaves.
const gatewayMarkHeader = 'x-dudko-gateway';
const gatewayMark = {gatewayMarkHeader: '1'};

/// The gateway the person connected. Nothing secret.
class GatewayConnection {
  const GatewayConnection({required this.url, this.imageModel = '', this.models});

  /// Its checked base address (`checkGatewayUrl`).
  final String url;

  /// The picture model typed in the form ('' : none).
  final String imageModel;

  /// Which of its listed models the app may use; null: not chosen (the rule of a server's).
  final ModelUse? models;

  /// The connection as the core takes it: the secrets by their refs.
  GatewaySpec get spec => GatewaySpec(
    baseUrl: url,
    tokenRef: gatewayTokenRef,
    accessRef: gatewayAccessRef,
    imageModel: imageModel.isEmpty ? null : imageModel,
  );

  GatewayConnection copyWith({ModelUse? models}) =>
      GatewayConnection(url: url, imageModel: imageModel, models: models ?? this.models);

  /// The web's field names.
  Map<String, Object?> toStored() => {
    'baseUrl': storableAddress(url) ?? '',
    'imageModel': ?storableText(imageModel),
    'models': ?models?.toJson(),
  };

  /// Null for anything that is no gateway: an address that breaks a rule is kept nowhere and
  /// used nowhere.
  static GatewayConnection? fromStored(Object? raw) {
    if (raw is! Map) return null;
    final url = raw['baseUrl'];
    if (url is! String) return null;
    final address = storableAddress(url);
    if (address == null) return null;
    final checked = checkGatewayUrl(address);
    if (!checked.ok) return null;
    final image = raw['imageModel'];
    final typed = image is String ? storableText(image) ?? '' : '';
    return GatewayConnection(
      url: checked.url!,
      imageModel: workersModelOf(typed) == null ? '' : typed,
      models: ModelUse.parse(raw['models']),
    );
  }
}

/// The gateway's secrets as typed or as kept (empty: none).
typedef GatewaySecrets = ({String token, String accessId, String accessSecret});

const noGatewaySecrets = (token: '', accessId: '', accessSecret: '');

/// The kept secrets of the gateway at [url], for that address only.
Future<GatewaySecrets> gatewaySecretsOf(ProviderCredentialStore keys, String url) async {
  final token = await keys.keyFor(gatewayTokenRef, providerType: gatewaySecretType, baseURL: url);
  final access = accessTokenOf(
    await keys.keyFor(gatewayAccessRef, providerType: gatewaySecretType, baseURL: url),
  );
  return (token: token ?? '', accessId: access.id, accessSecret: access.secret);
}

/// The headers of a request with [secrets] (checked: `cf-access-pair`, `local-header`).
Map<String, String> gatewayHeadersOf(GatewaySecrets secrets) => gatewayHeaders(
  token: secrets.token,
  accessId: secrets.accessId,
  accessSecret: secrets.accessSecret,
);

/// Keep [secrets] for the gateway at [url]: an empty one is removed. A refusal of the vault
/// throws.
Future<void> saveGatewaySecrets(
  ProviderCredentialStore keys,
  String url,
  GatewaySecrets secrets,
) async {
  final token = cleanGatewayToken(secrets.token);
  if (token.isEmpty) {
    await keys.deleteKey(gatewayTokenRef);
  } else {
    await keys.saveKey(
      ref: gatewayTokenRef,
      providerType: gatewaySecretType,
      baseURL: url,
      apiKey: token,
    );
  }
  if (secrets.accessId.trim().isEmpty || secrets.accessSecret.trim().isEmpty) {
    await keys.deleteKey(gatewayAccessRef);
  } else {
    await keys.saveKey(
      ref: gatewayAccessRef,
      providerType: gatewaySecretType,
      baseURL: url,
      apiKey: accessTokenJson(secrets.accessId, secrets.accessSecret),
    );
  }
}

Future<void> deleteGatewaySecrets(ProviderCredentialStore keys) async {
  await keys.deleteKey(gatewayTokenRef);
  await keys.deleteKey(gatewayAccessRef);
}

/// The gateway's models, asked for with [secrets] at its address only. What was typed is
/// checked first; a call that got no answer says why (`gatewayUnreachableError`).
Future<Listing> listGateway(
  GatewayConnection gateway,
  GatewaySecrets secrets, {
  http.Client? client,
}) async {
  try {
    return await listModels(
      gatewayProvider,
      ListingConfig(
        enabled: const {gatewayProvider},
        credentials: GatewayCredentials(secrets),
        gateway: gateway.spec,
        client: client,
      ),
    );
  } on ProviderError catch (e) {
    if (e.code == 'network' && e.status == null) {
      throw await gatewayUnreachableError(gateway.url);
    }
    rethrow;
  }
}

/// The secrets as a listing reads them (`GatewaySpec.requestHeaders`): the ones typed on the
/// form, or read from the vault just before.
class GatewayCredentials implements CredentialStore {
  GatewayCredentials(this.secrets);
  final GatewaySecrets secrets;

  @override
  Future<String?> getApiKey(String credentialRef) async => switch (credentialRef) {
    gatewayTokenRef => secrets.token.isEmpty ? null : secrets.token,
    gatewayAccessRef =>
      secrets.accessId.isEmpty && secrets.accessSecret.isEmpty
          ? null
          : jsonEncode({'id': secrets.accessId, 'secret': secrets.accessSecret}),
    _ => null,
  };

  @override
  String toString() => 'GatewayCredentials';
}
