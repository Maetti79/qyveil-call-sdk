#!/usr/bin/env python3
"""Pod configuration checks; these do NOT compile or archive the iOS app."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest

sys.dont_write_bytecode = True
from build_sdk import APP

IOS = APP / "modules/qyveil-call-candidate/ios"
RUBY = shutil.which("ruby")
if RUBY is None:
    candidates = sorted(Path("/nix/store").glob("*ruby-*/bin/ruby"))
    RUBY = str(candidates[-1]) if candidates else None

DSL = """
require 'json'
module Pod
  class Spec
    SETTERS = %w[name version summary author homepage license platforms source
                 static_framework frameworks source_files private_header_files
                 preserve_paths swift_version pod_target_xcconfig
                 vendored_frameworks resource_bundles].freeze
    attr_reader :fields, :dependencies
    def initialize
      @fields = {}
      @dependencies = []
    end
    def self.new
      spec = allocate
      spec.send(:initialize)
      yield spec
      spec
    end
    def dependency(*args)
      @dependencies << args
    end
    def method_missing(name, *args)
      key = name.to_s
      if key.end_with?('=') && SETTERS.include?(key.delete_suffix('='))
        @fields[key.delete_suffix('=')] = args.first
      else
        # CocoaPods' podspec attributes have writers, not arbitrary readers.
        # A permissive fake getter concealed a real pod-install failure.
        super
      end
    end
  end
end
# Match CocoaPods' shared evaluator binding: a podspec local named `path`
# can overwrite this Pathname even when assigned inside an inventory block.
require 'pathname'
path = Pathname.new(ARGV[0])
original_podspec_path = path
spec = eval(File.read(path), binding, path.to_s)
raise 'Podspec overwrote evaluator path' unless path.equal?(original_podspec_path)
puts JSON.generate({fields: spec.fields, dependencies: spec.dependencies,
                    evaluator_basename: path.basename.to_s})
"""


class CandidateWiringTests(unittest.TestCase):
    def config(self, enabled):
        if not RUBY:
            self.skipTest("Ruby required for real podspec configuration evaluation")
        env = dict(os.environ)
        env.pop("QYVEIL_INCLUDE_CALL_SDK", None)
        if enabled is not None:
            env["QYVEIL_INCLUDE_CALL_SDK"] = "1" if enabled else "0"
        result = subprocess.run([RUBY, "-e", DSL, str(IOS / "QyveilCallCandidate.podspec")],
                                env=env, text=True, capture_output=True, check=True)
        return json.loads(result.stdout)

    def test_explicit_opt_out_does_not_add_call_sdk(self):
        spec = self.config(False)
        self.assertNotIn("vendored_frameworks", spec["fields"])
        self.assertEqual(spec["dependencies"], [["ExpoModulesCore"]])
        self.assertNotIn("GCC_PREPROCESSOR_DEFINITIONS", spec["fields"]["pod_target_xcconfig"])

    def test_opt_in_requires_verified_sdk_and_preserves_existing_message_sdk(self):
        if not (IOS / "Vendor").exists():
            self.skipTest("Import verified candidate before checking enabled podspec")
        spec = self.config(True)
        self.assertEqual(spec["fields"]["vendored_frameworks"], "Vendor/LiveKitWebRTC.xcframework")
        self.assertIn(["JitsiWebRTC", "~> 155.0.0"], spec["dependencies"])
        self.assertIn("QYVEIL_CALL_SDK_CANDIDATE=1",
                      spec["fields"]["pod_target_xcconfig"]["GCC_PREPROCESSOR_DEFINITIONS"])
        self.assertIn("QyveilCallCandidateNotices", spec["fields"]["resource_bundles"])

    def test_current_integration_build_includes_sdk_without_remote_env(self):
        spec = self.config(None)
        self.assertEqual(spec["fields"]["frameworks"], ["AVFoundation", "CallKit", "PushKit"])
        self.assertEqual(spec["fields"]["vendored_frameworks"], "Vendor/LiveKitWebRTC.xcframework")
        config = json.loads((IOS.parent / "integration-build.json").read_text())
        self.assertIs(config["enableCalls"], False)
        self.assertIs(config["includeSDKForIntegrationTest"], True)

    def test_enabled_podspec_preserves_cocoapods_evaluator_path(self):
        spec = self.config(True)
        self.assertEqual(spec["evaluator_basename"], "QyveilCallCandidate.podspec")
        self.assertEqual(spec["fields"]["name"], "QyveilCallCandidate")

    def test_sdk_compiler_flags_are_combined_without_podspec_getters(self):
        spec = self.config(True)
        settings = spec["fields"]["pod_target_xcconfig"]
        self.assertIn("QYVEIL_CALL_SDK_CANDIDATE=1", settings["GCC_PREPROCESSOR_DEFINITIONS"])
        self.assertIn('$(inherited)', settings["OTHER_SWIFT_FLAGS"])
        self.assertIn('native/module.modulemap', settings["OTHER_SWIFT_FLAGS"])
        # Prove the test double rejects the exact API misuse from Launch logs.
        script = DSL + """
begin
  spec.pod_target_xcconfig
  raise 'Test double must reject unsupported podspec readers'
rescue NoMethodError => error
  raise unless error.name == :pod_target_xcconfig
end
"""
        result = subprocess.run([RUBY, "-e", script, str(IOS / "QyveilCallCandidate.podspec")],
                                env={**os.environ, "QYVEIL_INCLUDE_CALL_SDK": "0"},
                                text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_private_clang_import_and_inactive_calls(self):
        swift = (IOS / "QyveilCallCandidateModule.swift").read_text()
        self.assertIn("@_implementationOnly import QyveilCallCandidateNative", swift)
        native = (IOS / "native/QyveilCallCandidateNative.mm").read_text()
        self.assertNotIn('@"callsAvailable": @YES', native)
        self.assertNotIn('@"releaseReady": @YES', native)
        for expected in ("discardFrameWhenCryptorNotReady:YES", "keySize:256",
                         "LKRTCKeyDerivationAlgorithmHKDF", "uncryptedMagicBytes:nil"):
            self.assertIn(expected, native)
        self.assertNotIn("getUserMedia", native)
        self.assertNotIn("addTrack", native)
        self.assertNotIn("createOffer", native)
        self.assertEqual(json.loads((IOS.parent / "expo-module.config.json").read_text())
                         ["apple"]["modules"], ["QyveilCallCandidateModule"])

    def test_sdk_headers_do_not_share_a_translation_unit(self):
        native = (IOS / "native/QyveilCallCandidateNative.mm").read_text()
        self.assertIn('#import <LiveKitWebRTC/LiveKitWebRTC.h>', native)
        self.assertNotIn('#import <WebRTC/', native)
        self.assertNotIn('[RTCPeerConnectionFactory class]', native)
        self.assertIn('NSClassFromString(@"RTCPeerConnectionFactory")', native)
        self.assertIn('Class callSDKFactory = [LKRTCPeerConnectionFactory class]', native)
        self.assertIn('messageSDKFactory != Nil && callSDKFactory != Nil', native)
        self.assertIn('messageSDKFactory != callSDKFactory', native)

    def test_extended_packet_tests_use_shipped_sdk_and_public_fixtures_only(self):
        native = (IOS / "native/QyveilCallCandidateNative.mm").read_text()
        for expected in ('@"qualificationVersion": @2', "LKRTCDataPacketCryptor",
                         "LKRTCCryptorAlgorithmAesGcm", "QyveilPacketQualification()",
                         '@"packetTamperRejected"', '@"packetIVRejected"',
                         '@"packetKeyIndexRejected"', '@"packetWrongKeyRejected"',
                         '@"packetMissingKeyRejected"', '@"packetFixtureCiphertext"',
                         '@"packetFixtureIV"', "roundTrip && recovered"):
            self.assertIn(expected, native)
        for forbidden in ("NSURLSession", "NSUserDefaults", "SecItemCopyMatching",
                          "getUserMedia", '@"callsAvailable": @YES'):
            self.assertNotIn(forbidden, native)


if __name__ == "__main__":
    unittest.main()
