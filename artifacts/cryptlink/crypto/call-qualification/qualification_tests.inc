// Local Qyveil qualification tests, not upstream test/audit evidence.
// Included only in the isolated SDK candidate's existing test translation unit.
namespace webrtc {

TEST(QyveilCallSDK, CopiesDiscardPolicyAnd256BitSelection) {
  for (bool discard : {false, true}) {
    KeyProviderOptions options;
    options.discard_frame_when_cryptor_not_ready = discard;
    options.key_size = 256;
    options.key_derivation_algorithm = KeyDerivationAlgorithm::kHKDF;
    KeyProviderOptions copied(options);
    EXPECT_EQ(copied.discard_frame_when_cryptor_not_ready, discard);
    EXPECT_EQ(copied.frame_key_bits(), 256u);
    EXPECT_EQ(copied.key_derivation_algorithm, KeyDerivationAlgorithm::kHKDF);
  }
}

// This exercises the SDK's real key derivation and AES-GCM packet primitive.
// It does NOT exercise RTP/codec frame transforms or a peer connection.
TEST(QyveilCallSDK, Hkdf256RoundTripAndTamperRejection) {
  KeyProviderOptions options;
  options.key_size = 256;
  options.key_derivation_algorithm = KeyDerivationAlgorithm::kHKDF;
  options.discard_frame_when_cryptor_not_ready = true;
  options.failure_tolerance = 0;
  options.ratchet_window_size = 0;
  options.ratchet_salt = std::vector<uint8_t>(32, 17);
  auto provider = webrtc::make_ref_counted<DefaultKeyProviderImpl>(options);
  // Fixed public test fixtures, never application/call keys.
  provider->SetKey("qualification", 0, std::vector<uint8_t>(32, 23));
  auto handler = provider->GetKey("qualification");
  ASSERT_NE(handler, nullptr);
  auto keyset = handler->GetKeySet(0);
  ASSERT_NE(keyset, nullptr);
  ASSERT_EQ(keyset->encryption_key.size(), 32u);

  auto cryptor = webrtc::make_ref_counted<DataPacketCryptor>(
      FrameCryptorTransformer::Algorithm::kAesGcm, provider);
  const std::vector<uint8_t> plaintext = {1, 3, 5, 7, 11, 13};
  auto encrypted = cryptor->Encrypt("qualification", 0, plaintext);
  ASSERT_TRUE(encrypted.ok());
  EXPECT_NE(encrypted.value()->data, plaintext);
  EXPECT_EQ(encrypted.value()->data.size(), plaintext.size() + 16u);
  EXPECT_EQ(encrypted.value()->iv.size(), 12u);
  auto decrypted = cryptor->Decrypt("qualification", encrypted.value());
  ASSERT_TRUE(decrypted.ok());
  EXPECT_EQ(decrypted.value(), plaintext);

  encrypted.value()->data[0] ^= 1;
  EXPECT_FALSE(cryptor->Decrypt("qualification", encrypted.value()).ok());
  encrypted.value()->data[0] ^= 1;
  encrypted.value()->iv[0] ^= 1;
  EXPECT_FALSE(cryptor->Decrypt("qualification", encrypted.value()).ok());
}

TEST(QyveilCallSDK, WrongAndMissingKeysFailAndRatchetStays256Bit) {
  KeyProviderOptions options;
  options.key_size = 256;
  options.key_derivation_algorithm = KeyDerivationAlgorithm::kHKDF;
  options.discard_frame_when_cryptor_not_ready = true;
  options.failure_tolerance = 0;
  options.ratchet_window_size = 0;
  options.ratchet_salt = std::vector<uint8_t>(32, 17);
  auto provider = webrtc::make_ref_counted<DefaultKeyProviderImpl>(options);
  provider->SetKey("qualification", 0, std::vector<uint8_t>(32, 23));
  auto cryptor = webrtc::make_ref_counted<DataPacketCryptor>(
      FrameCryptorTransformer::Algorithm::kAesGcm, provider);
  auto encrypted = cryptor->Encrypt("qualification", 0, {2, 4, 6, 8});
  ASSERT_TRUE(encrypted.ok());
  EXPECT_FALSE(cryptor->Decrypt("unknown-participant", encrypted.value()).ok());
  EXPECT_FALSE(cryptor->Encrypt("unknown-participant", 0, {1}).ok());

  provider->SetKey("qualification", 0, std::vector<uint8_t>(32, 29));
  EXPECT_FALSE(cryptor->Decrypt("qualification", encrypted.value()).ok());
  auto handler = provider->GetKey("qualification");
  ASSERT_NE(handler, nullptr);
  handler->RatchetKey(0);
  auto keyset = handler->GetKeySet(0);
  ASSERT_NE(keyset, nullptr);
  EXPECT_EQ(keyset->encryption_key.size(), 32u);
}

}  // namespace webrtc
