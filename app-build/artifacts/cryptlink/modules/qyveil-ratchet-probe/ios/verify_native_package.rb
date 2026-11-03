# Packaging consistency only: this cannot establish binary provenance against a
# malicious build operator, Apple linking, or correct behavior on an iPhone.
require 'digest'
require 'json'

module QyveilNativePackage
  def self.verify!(module_directory)
    qyveil_module = File.expand_path(module_directory)
    qyveil_crate = File.expand_path('../../../crypto/olm-qualification', qyveil_module)
    qyveil_record = JSON.parse(File.read(File.join(qyveil_module, 'build-evidence.json')))
    qyveil_inputs = ['Cargo.toml', 'Cargo.lock'] +
      Dir.glob(File.join(qyveil_crate, 'src', '*.rs')).sort.map { |input| input.delete_prefix(qyveil_crate + '/') }
    qyveil_expected = qyveil_inputs.to_h do |input|
      [input, Digest::SHA256.file(File.join(qyveil_crate, input)).hexdigest]
    end
    unless qyveil_record['source_sha256'] == qyveil_expected
      raise 'Qyveil messaging core is stale. Rebuild and package both iOS Rust libraries before pod install.'
    end
    %w[ios-arm64 ios-arm64-simulator].each do |variant|
      qyveil_name = "#{variant}/libqyveil_olm_qualification.a"
      qyveil_archive = File.join(qyveil_module, 'QyveilOlm.xcframework', qyveil_name)
      unless Digest::SHA256.file(qyveil_archive).hexdigest == qyveil_record.fetch('files').fetch(qyveil_name)
        raise "Qyveil packaged library hash mismatch: #{variant}. Rebuild and package both iOS Rust libraries."
      end
      qyveil_bytes = File.binread(qyveil_archive)
      unless qyveil_bytes.include?('FileStatus') && qyveil_bytes.include?('pending_file_version')
        raise "Qyveil packaged library lacks the one-time capability probe: #{variant}."
      end
      unless qyveil_bytes.include?('ProcessControl') && qyveil_bytes.include?('control_processing_version')
        raise "Qyveil packaged library lacks control-only processing: #{variant}."
      end
      unless qyveil_bytes.include?('ReserveRenewal') && qyveil_bytes.include?('renewal_reservation_version')
        raise "Qyveil packaged library lacks renewal reservations: #{variant}."
      end
    end
    true
  end
end
