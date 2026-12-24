require 'minitest/autorun'
require 'yaml'
require 'open3'
require 'tmpdir'
require 'fileutils'

# Tests for platform-model/model.yaml and scripts/render-model.rb: the rendered
# files follow the model, a broken model is refused, and the files that are not
# generated (enums, labels, catalog groups, plugin config) agree with the model.
class PlatformModelTest < Minitest::Test
  MODEL = YAML.load_file('platform-model/model.yaml')
  UNITS = MODEL.fetch('businessUnits')
  PROMISES = MODEL.fetch('promises')

  def render(*args)
    Open3.capture3('ruby', 'scripts/render-model.rb', *args)
  end

  def with_model(mutation)
    Dir.mktmpdir do |dir|
      model = Marshal.load(Marshal.dump(MODEL))
      mutation.call(model)
      path = File.join(dir, 'model.yaml')
      File.write(path, model.to_yaml)
      yield path, dir
    end
  end

  def test_rendered_files_match_the_model
    _out, err, status = render('--check')
    assert status.success?, "rendered files differ from the model:\n#{err}"
  end

  def test_check_names_a_file_that_drifted
    Dir.mktmpdir do |root|
      Dir.glob('{promises,tenants,backstage}/**/*', File::FNM_DOTMATCH).each do |path|
        next unless File.file?(path) && path =~ /rbac\.yaml\z|business-unit-groups\.yaml\z|accessLevels\.generated\.ts\z/

        FileUtils.mkdir_p(File.join(root, File.dirname(path)))
        FileUtils.cp(path, File.join(root, path))
      end
      FileUtils.mkdir_p(File.join(root, 'platform-model'))
      FileUtils.cp('platform-model/model.yaml', File.join(root, 'platform-model/model.yaml'))
      drifted = File.join(root, 'promises/keyvault/rbac.yaml')
      File.write(drifted, File.read(drifted) + "# hand edit\n")
      _out, err, status = render('--check', '--root', root)
      refute status.success?
      assert_includes err, 'promises/keyvault/rbac.yaml'
    end
  end

  def test_each_promise_binds_exactly_its_requesters
    PROMISES.each do |name, promise|
      docs = YAML.load_stream(File.read("promises/#{name}/rbac.yaml"))
      binding = docs.find { |d| d['kind'] == 'RoleBinding' && d['metadata']['name'] == "#{name}-requester" }
      groups = binding['subjects'].select { |s| s['kind'] == 'Group' }.map { |s| s['name'] }.sort
      expected = promise['requesters'].map { |u| "oidc:#{UNITS[u]['groupObjectId']}" }.sort
      assert_equal expected, groups, "#{name}: groups in rbac.yaml differ from requesters"
      role = docs.find { |d| d['kind'] == 'ClusterRole' }
      assert_equal [promise['resource']], role['rules'][0]['resources']
    end
  end

  def test_every_promise_of_the_model_exists_with_the_request_kind_of_the_model
    PROMISES.each do |name, promise|
      manifest = YAML.load_file("promises/#{name}/promise.yaml")
      assert_equal name, manifest.dig('metadata', 'name')
      assert_equal promise['resource'], manifest.dig('spec', 'api', 'spec', 'names', 'plural'), "#{name}: request kind plural"
    end
    listed = YAML.load_file('appsets/hub/kratix-promises.yaml').dig('spec', 'generators', 0, 'matrix', 'generators', 1, 'list', 'elements').map { |e| e['promise'] }
    assert_equal PROMISES.keys.sort, listed.sort, 'appsets/hub/kratix-promises.yaml lists different Promises than the model'
  end

  # Kratix names the service account of a pipeline <promise>-resource-<workflow>-<pipeline name>.
  def test_pipeline_service_accounts_of_the_model_are_the_ones_kratix_derives
    PROMISES.each do |name, promise|
      next unless promise['pipeline']

      manifest = YAML.load_file("promises/#{name}/promise.yaml")
      derived = manifest.dig('spec', 'workflows', 'resource', 'configure').map { |p| "#{name}-resource-configure-#{p.dig('metadata', 'name')}" }
      assert_includes derived, promise['pipeline']['serviceAccount'], "#{name}: pipeline.serviceAccount does not match a pipeline of promise.yaml"
    end
  end

  def test_the_resource_group_helper_is_identical_in_the_pipelines_that_use_it
    # Promises whose pipeline only creates the ResourceGroupRequest use the shared helper;
    # the composer (team-onboarding) has its own children.go.
    kinds = PROMISES.select { |_, p| (p['pipeline'] || {}).fetch('creates', []) == ['resourcegrouprequests'] }.keys
    refute_empty kinds
    files = kinds.map { |k| File.read("promises/#{k}/workflows/resource/configure/resourcegroup.go") }
    assert_equal 1, files.uniq.size, "resourcegroup.go differs between #{kinds.join(' and ')}"
  end

  def test_business_unit_groups_configmap_has_every_unit
    cm = YAML.load_file('tenants/platform/kratix/base/configs/workload/business-unit-groups.yaml')
    expected = UNITS.map { |key, unit| [key, "oidc:#{unit['groupObjectId']}"] }.to_h
    assert_equal expected, cm['data']
  end

  def test_headlamp_rbac_views_all_units_and_admin_gets_cluster_admin
    docs = YAML.load_stream(File.read('tenants/platform/headlamp/base/configs/rbac.yaml'))
    admin_key, admin = UNITS.find { |_, u| u['admin'] }
    crb = docs.find { |d| d['kind'] == 'ClusterRoleBinding' && d['roleRef']['name'] == 'cluster-admin' }
    assert_equal ["oidc:#{admin['groupObjectId']}"], crb['subjects'].map { |s| s['name'] }, "cluster-admin only for #{admin_key}"
    viewer = docs.find { |d| d['kind'] == 'ClusterRoleBinding' && d['metadata']['name'] == 'promise-viewer-konstruct-teams' }
    assert_equal UNITS.values.map { |u| "oidc:#{u['groupObjectId']}" }.sort, viewer['subjects'].map { |s| s['name'] }.sort
    kinds = docs.find { |d| d['kind'] == 'ClusterRole' && d['metadata']['name'] == 'promise-request-viewer' }
    assert_equal PROMISES.values.map { |p| p['resource'] }.sort, kinds['rules'][0]['resources']
  end

  def test_access_map_lists_the_requesters
    ts = File.read('backstage/app/packages/backend/src/accessLevels.generated.ts')
    PROMISES.each do |name, promise|
      line = ts.lines.find { |l| l =~ /\A  '?#{Regexp.escape(name)}'?:/ }
      refute_nil line, "#{name} missing in accessLevels.generated.ts"
      assert_equal promise['requesters'], line.split(': ', 2).last.scan(/'([a-z-]+)'/).flatten
    end
  end

  def test_pipeline_creates_renders_a_scoped_role
    mutation = lambda do |model|
      model['promises']['keyvault']['pipeline'] = {
        'serviceAccount' => 'keyvault-resource-configure-configure-keyvault',
        'creates' => ['namespacerequests']
      }
    end
    with_model(mutation) do |path, _dir|
      Dir.mktmpdir do |root|
        _out, err, status = render('--model', path, '--root', root)
        assert status.success?, err
        docs = YAML.load_stream(File.read(File.join(root, 'promises/keyvault/rbac.yaml')))
        role = docs.find { |d| d['kind'] == 'Role' }
        assert_equal 'kratix-workloads', role['metadata']['namespace']
        assert_equal ['namespacerequests'], role['rules'][0]['resources']
        assert_equal %w[create get list], role['rules'][0]['verbs']
        bound = docs.find { |d| d['kind'] == 'RoleBinding' && d['metadata']['name'] == 'keyvault-pipeline-creates' }
        assert_equal 'keyvault-resource-configure-configure-keyvault', bound['subjects'][0]['name']
      end
    end
  end

  def test_model_errors_are_refused_with_the_name
    cases = {
      'unknown requester' => [->(m) { m['promises']['keyvault']['requesters'] << 'commerce' }, 'commerce'],
      'no admin' => [->(m) { m['businessUnits']['platform'].delete('admin') }, 'admin'],
      'duplicate group id' => [->(m) { m['businessUnits']['product']['groupObjectId'] = m['businessUnits']['platform']['groupObjectId'] }, 'share'],
      'bad uuid' => [->(m) { m['businessUnits']['product']['groupObjectId'] = 'not-a-uuid' }, 'UUID'],
      'empty requesters' => [->(m) { m['promises']['namespace']['requesters'] = [] }, 'requesters']
    }
    cases.each do |label, (mutation, expected)|
      with_model(mutation) do |path, dir|
        _out, err, status = render('--check', '--model', path, '--root', dir)
        refute status.success?, "#{label}: expected the model to be refused"
        assert_includes err, expected, label
      end
    end
  end

  def test_missing_or_broken_input_is_a_clean_error
    _out, err, status = render('--check', '--model', '/nonexistent/model.yaml')
    assert_equal 1, status.exitstatus
    assert_includes err, 'cannot read the model'
    refute_includes err, 'from '
    _out, err, status = render('--check', '--root')
    assert_equal 1, status.exitstatus
    assert_includes err, '--root needs a value'
    Dir.mktmpdir do |dir|
      path = File.join(dir, 'model.yaml')
      File.write(path, "businessUnits: [unclosed\n")
      _out, err, status = render('--check', '--model', path)
      assert_equal 1, status.exitstatus
      assert_includes err, 'cannot read the model'
    end
    with_model(->(m) { m['businessUnits']['product'] = 'not a mapping' }) do |path, dir|
      _out, err, status = render('--check', '--model', path, '--root', dir)
      assert_equal 1, status.exitstatus
      assert_includes err, 'must be a mapping'
      refute_includes err, 'NoMethodError'
    end
  end

  # -- the files that are not generated agree with the model ------------------

  def test_team_onboarding_business_unit_enum_equals_the_model
    promise = YAML.load_file('promises/team-onboarding/promise.yaml')
    enum = promise.dig('spec', 'api', 'spec', 'versions', 0, 'schema', 'openAPIV3Schema', 'properties', 'spec', 'properties', 'businessUnit', 'enum')
    assert_equal UNITS.keys.sort, enum.sort, 'promises/team-onboarding/promise.yaml: businessUnit enum differs from the business units of the model'
  end

  def test_backstage_template_business_unit_enums_are_business_units
    Dir.glob('backstage/templates/*.yaml').each do |path|
      template = YAML.load_file(path)
      Array(template.dig('spec', 'parameters')).each do |page|
        enum = page.dig('properties', 'businessUnit', 'enum')
        next unless enum

        assert_empty enum - UNITS.keys, "#{path}: businessUnit enum has a value that is not a business unit"
      end
    end
  end

  def test_templates_carry_the_access_label_of_their_promise
    published = YAML.load_file('tenants/platform/backstage/base/helm-values.yaml')
                    .dig('backstage', 'appConfig', 'catalog', 'locations').map { |l| l['target'].to_s.split('/').last }
    by_template = {
      'namespace-request.yaml' => 'namespace',
      'keyvault-request.yaml' => 'keyvault',
      'storage-account-request.yaml' => 'storage-account',
      'resource-group-request.yaml' => 'resource-group',
      'onboarding-wizard.yaml' => 'team-onboarding'
    }
    by_template.each do |file, promise|
      assert_includes published, file, "#{file} is not published in helm-values.yaml"
      assert PROMISES.key?(promise)
      template = YAML.load_file("backstage/templates/#{file}")
      assert_equal promise, template.dig('metadata', 'labels', 'teknologi.io/access'), "#{file}: access label"
    end
  end

  def test_every_business_unit_has_a_backstage_group
    names = YAML.load_stream(File.read('backstage/catalog/groups.yaml')).select { |d| d['kind'] == 'Group' }.map { |d| d['metadata']['name'] }
    assert_empty UNITS.keys - names, 'business units without a Backstage Group entity'
  end

  def test_headlamp_plugin_admin_business_unit_is_the_model_admin
    config = File.read('headlamp/plugins/kratix-console/src/platform.config.ts')
    admin_key = UNITS.find { |_, u| u['admin'] }.first
    assert_match(/adminBusinessUnit: '#{admin_key}'/, config)
  end
end
