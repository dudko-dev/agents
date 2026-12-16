// Where the app points a person for its privacy policy, and the providers' own privacy policies
// the consent links. The app has no server of its own: these are links, nothing it calls.

/// The app's privacy policy (Settings → App and data → Your data, the store listings).
const privacyPolicyUrl = 'https://agent.dudko.dev/privacy/';

/// Each provider's own privacy policy, by the app's provider id (`providers.g.dart`). A provider
/// without one here is named in the consent without a link.
const providerPolicies = {
  'google': 'https://policies.google.com/privacy',
  'anthropic': 'https://www.anthropic.com/legal/privacy',
  'openai': 'https://openai.com/policies/privacy-policy/',
  'openrouter': 'https://openrouter.ai/privacy',
  'deepseek': 'https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html',
  'qwen':
      'https://www.alibabacloud.com/help/en/legal/latest/alibaba-cloud-international-website-privacy-policy',
  'kimi': 'https://platform.kimi.ai/docs/agreement/userprivacy',
};
