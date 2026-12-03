require 'minitest/autorun'
require 'yaml'

# The Konstruct agent's identity must stay read-only and must never reach
# Secrets, directly or through objects that embed them.
class KonstructReaderTest < Minitest::Test
  ROOT = File.expand_path('..', __dir__)
  RBAC = File.join(ROOT, 'tenants/platform/konstruct-reader/base/configs/rbac.yaml')
  READ = %w[get list watch].freeze
  EMBEDS_SECRETS = %w[kubernetes.crossplane.io kubernetes.m.crossplane.io].freeze
  CONFIGS_ONLY = %w[providerconfigs providerconfigusages clusterproviderconfigs].freeze

  def resources
    @resources ||= YAML.load_stream(File.read(RBAC)).compact
  end

  def test_platform_role_is_read_only_and_skips_secrets
    role = resources.find { |r| r['kind'] == 'ClusterRole' && r.dig('metadata', 'name') == 'konstruct-reader-platform' }
    refute_nil role
    role.fetch('rules').each do |rule|
      assert_empty rule.fetch('verbs') - READ, "write verb in #{rule.inspect}"
      groups = rule.fetch('apiGroups')
      unless (groups & EMBEDS_SECRETS).empty?
        assert_empty groups - EMBEDS_SECRETS, "mixed rule #{rule.inspect}"
        assert_empty rule.fetch('resources') - CONFIGS_ONLY, "Objects that embed Secrets in #{rule.inspect}"
      end
      refute_includes groups, '*'
      if groups.include?('')
        assert_empty rule.fetch('resources') & %w[secrets *], "core Secrets in #{rule.inspect}"
      end
    end
  end

  def test_bindings_are_view_and_platform_only
    bindings = resources.select { |r| r['kind'] == 'ClusterRoleBinding' }
    assert_equal %w[konstruct-reader-platform view], bindings.map { |b| b.dig('roleRef', 'name') }.sort
    bindings.each do |b|
      assert_equal [{ 'kind' => 'ServiceAccount', 'name' => 'konstruct-reader', 'namespace' => 'kube-system' }], b['subjects']
    end
  end
end
