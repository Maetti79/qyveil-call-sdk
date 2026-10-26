Pod::Spec.new do |s|
  s.name = 'CryptLinkGuard'
  s.version = '1.0.0'
  s.summary = 'Per-use biometric protection and native timed message rendering'
  s.description = s.summary
  s.author = 'CryptLink'
  s.homepage = 'https://example.invalid/cryptlink'
  s.license = { :type => 'MIT' }
  s.platforms = { :ios => '16.0' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.9'
end