require_relative 'verify_native_package'
QyveilNativePackage.verify!(__dir__)

Pod::Spec.new do |s|
  s.name = 'QyveilRatchetProbe'
  s.version = '0.1.0'
  s.summary = 'Synthetic-only native Olm qualification for Qyveil'
  s.author = 'Qyveil'
  s.homepage = 'https://github.com/matrix-org/vodozemac'
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.platforms = { :ios => '16.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # Same libwebrtc as react-native-webrtc, but native receive never starts JS.
  s.dependency 'JitsiWebRTC', '~> 155.0.0'
  s.source_files = '*.swift', 'audio/**/*.{c,h}'
  # APNs loc-key resolves from the application's main localized resources.
  s.resources = 'Resources/**/*.strings'
  s.vendored_frameworks = 'QyveilOlm.xcframework'
  s.preserve_paths = 'include/*', 'THIRD_PARTY_NOTICES.txt', 'build-evidence.json', 'verify_native_package.rb', 'rust-licenses/**/*', 'audio/module.modulemap'
  s.resource_bundles = {
    'QyveilWalletRecovery' => ['Resources/bip39-english.txt'],
    'QyveilRatchetNotices' => ['LICENSE', 'THIRD_PARTY_NOTICES.txt', 'rust-licenses', 'audio/CYRINX-LICENSE.txt', 'audio/NOTICE', 'audio/kissfft/COPYING', 'audio/kissfft/BSD-3-Clause.txt']
  }
  s.frameworks = 'Security', 'Foundation', 'CryptoKit', 'MultipeerConnectivity', 'UIKit', 'AVFoundation', 'UserNotifications', 'BackgroundTasks'
  s.libraries = 'sqlite3'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = {
    'OTHER_SWIFT_FLAGS' => '$(inherited) -Xcc -fmodule-map-file="$(PODS_TARGET_SRCROOT)/include/module.modulemap" -Xcc -fmodule-map-file="$(PODS_TARGET_SRCROOT)/audio/module.modulemap"',
    'HEADER_SEARCH_PATHS' => '$(inherited) "$(PODS_TARGET_SRCROOT)/audio/include" "$(PODS_TARGET_SRCROOT)/audio/kissfft"',
    'GCC_PREPROCESSOR_DEFINITIONS' => '$(inherited) kiss_fft_scalar=double'
  }
end