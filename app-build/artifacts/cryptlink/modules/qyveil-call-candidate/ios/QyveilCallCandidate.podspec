require 'json'
require 'digest'

Pod::Spec.new do |s|
  s.name = 'QyveilCallCandidate'
  s.version = '0.1.0'
  s.summary = 'Isolated call SDK qualification; calls remain unavailable'
  s.author = 'Qyveil'
  s.homepage = 'https://github.com/webrtc-sdk/webrtc'
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.platforms = { :ios => '16.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.frameworks = 'AVFoundation', 'CallKit', 'PushKit'
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift', 'native/*.{h,mm}'
  s.private_header_files = 'native/*.h'
  s.preserve_paths = 'native/module.modulemap'
  s.swift_version = '5.9'
  flags = '$(inherited) -Xcc -fmodule-map-file="$(PODS_TARGET_SRCROOT)/native/module.modulemap"'
  sdk_build_settings = { 'OTHER_SWIFT_FLAGS' => flags }
  # Explicit test-build opt-in, also available to Launch without remote secrets.
  build = JSON.parse(File.read(File.join(__dir__, '../integration-build.json')))
  raise 'Invalid SDK integration build configuration' unless build['schema'] == 1 && build['enableCalls'] == false
  override = ENV['QYVEIL_INCLUDE_CALL_SDK']
  raise 'QYVEIL_INCLUDE_CALL_SDK must be 0 or 1' unless override.nil? || ['0', '1'].include?(override)
  enabled = override.nil? ? build['includeSDKForIntegrationTest'] == true : override == '1'
  if enabled
    vendor = File.join(__dir__, 'Vendor')
    lock_path = File.expand_path('../../../crypto/call-qualification/candidate-lock.json', __dir__)
    lock = JSON.parse(File.read(lock_path))
    installed = JSON.parse(File.read(File.join(vendor, 'candidate-lock.json')))
    raise 'Call SDK cache does not match pinned candidate' unless lock == installed
    receipt = JSON.parse(File.read(File.join(vendor, 'qualification.json')))
    unless receipt['artifactSHA256'] == lock['frameworkSHA256'] &&
           receipt['iosCompileAndLinkPassed'] == true && receipt['releaseReady'] == false
      raise 'Invalid call SDK qualification receipt'
    end
    # Exact installed file bytes, not only a copied receipt, must match.
    inventory_bytes = File.read(File.join(vendor, 'file-sha256.json'))
    metadata_files = ['candidate-lock.json', 'file-sha256.json']
    expected_inventory_hash = lock['fileInventorySHA256']
    if File.exist?(File.join(vendor, 'build-package-lock.json'))
      build_profile_path = File.expand_path('../../../crypto/call-qualification/build-package-lock.json', __dir__)
      build_profile = JSON.parse(File.read(build_profile_path))
      installed_profile = JSON.parse(File.read(File.join(vendor, 'build-package-lock.json')))
      unless installed_profile == build_profile && build_profile['schema'] == 1 &&
             build_profile['profile'] == 'no-debug-symbols' &&
             build_profile['qualifiedBundleSHA256'] == lock['bundleSHA256'] &&
             build_profile['qualifiedInventorySHA256'] == lock['fileInventorySHA256'] &&
             build_profile['executableBytesChanged'] == false && build_profile['releaseReady'] == false
        raise 'Invalid reduced SDK profile'
      end
      qualified_bytes = File.read(File.join(vendor, 'qualified-file-sha256.json'))
      raise 'Qualified SDK inventory changed' unless Digest::SHA256.hexdigest(qualified_bytes) == lock['fileInventorySHA256']
      expected_inventory_hash = build_profile['buildInventorySHA256']
      metadata_files += ['qualified-file-sha256.json', 'build-package-lock.json']
    end
    raise 'Call SDK inventory changed' unless Digest::SHA256.hexdigest(inventory_bytes) == expected_inventory_hash
    inventory = JSON.parse(inventory_bytes)
    sdk_entries = Dir.glob(File.join(vendor, '**/*'), File::FNM_DOTMATCH)
    raise 'Call SDK symlinks are forbidden' if sdk_entries.any? { |p| File.symlink?(p) }
    actual = sdk_entries.select { |p| File.file?(p) }.map { |p| p.delete_prefix(vendor + '/') }
    expected = inventory.keys + metadata_files
    raise 'Call SDK cache has missing or extra files' unless actual.sort == expected.sort
    inventory.each do |relative, expected|
      # CocoaPods evals podspecs in a binding containing its own Pathname `path`.
      # Do not replace that evaluator local with a file-name String.
      sdk_inventory_file = File.expand_path(relative, vendor)
      raise 'Unsafe call SDK inventory path' unless sdk_inventory_file.start_with?(vendor + '/')
      raise "Call SDK file changed: #{relative}" unless File.file?(sdk_inventory_file) && Digest::SHA256.file(sdk_inventory_file).hexdigest == expected
    end
    raise 'Empty call SDK inventory' if inventory.empty?
    s.dependency 'JitsiWebRTC', '~> 155.0.0'
    s.vendored_frameworks = 'Vendor/LiveKitWebRTC.xcframework'
    s.resource_bundles = {
      'QyveilCallCandidateNotices' => ['Vendor/LiveKitWebRTC.xcframework/LICENSE*',
        'Vendor/LiveKitWebRTC.xcframework/UPSTREAM-*',
        'Vendor/LiveKitWebRTC.xcframework/QYVEIL-*',
        'Vendor/qualification.json', 'Vendor/source-lock.json', 'Vendor/candidate-lock.json']
    }
    sdk_build_settings['GCC_PREPROCESSOR_DEFINITIONS'] = '$(inherited) QYVEIL_CALL_SDK_CANDIDATE=1'
    if build['includeExperimentalLiveCalls'] == true
      required_patch = File.expand_path('../../../crypto/call-qualification/patches/preserve-discard-policy.diff', __dir__)
      unless receipt['mediaFrameTestsPassed'] == true && receipt['truncatedFrameTestsPassed'] == true &&
             receipt['localPatchSHA256'] == Digest::SHA256.file(required_patch).hexdigest
        raise 'Experimental calls require the rebuilt frame-hardened SDK and passing media/truncated-frame tests. Run SDK qualification and import its candidate before starting an iOS build.'
      end
      sdk_build_settings['GCC_PREPROCESSOR_DEFINITIONS'] += ' QYVEIL_EXPERIMENTAL_LIVE_CALLS=1'
    end
  end
  s.pod_target_xcconfig = sdk_build_settings
end
