// Local Qyveil tests of the real pinned FrameCryptorTransformer.
// Mock objects supply encoded-frame bytes/metadata; cryptography and frame
// transformation are NOT mocked. Not a codec, RTP-network or iPhone test.
#include <mutex>
#include <optional>
#include <span>

#include <openssl/aead.h>
#include "api/test/mock_transformable_audio_frame.h"
#include "api/test/mock_transformable_video_frame.h"
#include "api/units/time_delta.h"
#include "rtc_base/event.h"

namespace webrtc {
namespace {

using QDirection = TransformableFrameInterface::Direction;
using QMedia = FrameCryptorTransformer::MediaType;

template <typename T>
class QyveilTrackedFrame : public testing::NiceMock<T> {
 public:
  explicit QyveilTrackedFrame(Event* completed) : completed_(completed) {}
  ~QyveilTrackedFrame() override { completed_->Set(); }
 private:
  Event* completed_;
};

class QyveilFrameSink : public TransformedFrameCallback {
 public:
  void OnTransformedFrame(
      std::unique_ptr<TransformableFrameInterface> frame) override {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto data = frame->GetData();
    bytes_ = std::vector<uint8_t>(data.begin(), data.end());
    ++count_;
  }
  std::optional<std::vector<uint8_t>> Take() {
    std::lock_guard<std::mutex> lock(mutex_);
    EXPECT_LE(count_, 1);
    return bytes_;
  }
 private:
  std::mutex mutex_;
  int count_ = 0;
  std::optional<std::vector<uint8_t>> bytes_;
};

scoped_refptr<DefaultKeyProviderImpl> QyveilMediaProvider(int fixture) {
  KeyProviderOptions options;
  options.key_size = 256;
  options.key_derivation_algorithm = KeyDerivationAlgorithm::kHKDF;
  options.shared_key = false;
  options.discard_frame_when_cryptor_not_ready = true;
  options.failure_tolerance = 0;
  options.ratchet_window_size = 0;
  options.key_ring_size = 2;
  options.ratchet_salt = std::vector<uint8_t>(32, 17);
  options.uncrypted_magic_bytes.clear();
  auto provider = make_ref_counted<DefaultKeyProviderImpl>(options);
  if (fixture >= 0) {
    provider->SetKey("public-frame-fixture", 0,
                     std::vector<uint8_t>(32, fixture));
  }
  return provider;
}

template <typename T>
void QyveilSetFrameDefaults(T* frame,
                           const std::shared_ptr<std::vector<uint8_t>>& bytes,
                           QDirection direction) {
  ON_CALL(*frame, GetData()).WillByDefault(
      [bytes]() { return std::span<const uint8_t>(*bytes); });
  ON_CALL(*frame, SetData(testing::_)).WillByDefault(
      [bytes](std::span<const uint8_t> data) {
        // Source may alias current data; copy before changing the backing store.
        std::vector<uint8_t> copied(data.begin(), data.end());
        *bytes = std::move(copied);
      });
  ON_CALL(*frame, GetSsrc()).WillByDefault(testing::Return(4711));
  ON_CALL(*frame, GetTimestamp()).WillByDefault(testing::Return(90000));
  ON_CALL(*frame, GetDirection()).WillByDefault(testing::Return(direction));
}

std::optional<std::vector<uint8_t>> QyveilTransformMedia(
    QMedia media, QDirection direction, const std::vector<uint8_t>& input,
    scoped_refptr<KeyProvider> provider, bool key_frame = false) {
  // The frame destructor is an explicit worker completion barrier, including
  // drop paths. A negative result cannot be inferred from an arbitrary sleep.
  Event completed;
  auto sink = make_ref_counted<QyveilFrameSink>();
  // This pinned class already inherits RefCountedObject<FrameTransformerInterface>.
  // make_ref_counted's overloads intentionally exclude this concrete,
  // already-refcounted type; adopt it directly into its owning scoped_refptr.
  scoped_refptr<FrameCryptorTransformer> transformer(new FrameCryptorTransformer(
      nullptr, "public-frame-fixture", media,
      FrameCryptorTransformer::Algorithm::kAesGcm, provider));
  transformer->SetEnabled(true);
  transformer->SetKeyIndex(0);
  scoped_refptr<FrameTransformerInterface> public_api = transformer;
  auto bytes = std::make_shared<std::vector<uint8_t>>(input);
  if (media == QMedia::kAudioFrame) {
    public_api->RegisterTransformedFrameCallback(sink);
    auto frame = std::make_unique<QyveilTrackedFrame<MockTransformableAudioFrame>>(&completed);
    QyveilSetFrameDefaults(frame.get(), bytes, direction);
    public_api->Transform(std::move(frame));
  } else {
    public_api->RegisterTransformedFrameSinkCallback(sink, 4711);
    auto frame = std::make_unique<QyveilTrackedFrame<MockTransformableVideoFrame>>(&completed);
    QyveilSetFrameDefaults(frame.get(), bytes, direction);
    auto header = std::make_shared<RTPVideoHeader>();
    header->codec = VideoCodecType::kVideoCodecVP8;
    ON_CALL(*frame, header()).WillByDefault(testing::ReturnRef(*header));
    ON_CALL(*frame, IsKeyFrame()).WillByDefault(testing::Return(key_frame));
    // Keep the referenced header alive until the worker destroys the frame.
    ON_CALL(*frame, Metadata()).WillByDefault([header]() { return VideoFrameMetadata(); });
    public_api->Transform(std::move(frame));
  }
  EXPECT_TRUE(completed.Wait(TimeDelta::Seconds(5))) << "Frame worker did not complete";
  // Join the worker even on timeout before Event or callback storage expires.
  public_api = nullptr;
  transformer = nullptr;
  return sink->Take();
}

struct QyveilWireParts {
  std::span<const uint8_t> header;
  std::span<const uint8_t> ciphertext;
  std::span<const uint8_t> iv;
};

std::optional<QyveilWireParts> QyveilSplitWire(
    std::span<const uint8_t> wire, size_t clear_bytes) {
  constexpr size_t kIvBytes = 12;
  constexpr size_t kTrailerBytes = 2;
  constexpr size_t kTagBytes = 16;
  constexpr size_t kSuffixBytes = kIvBytes + kTrailerBytes;
  if (wire.size() < kSuffixBytes + kTagBytes ||
      clear_bytes > wire.size() - kSuffixBytes - kTagBytes) {
    return std::nullopt;
  }
  return QyveilWireParts{
      wire.first(clear_bytes),
      wire.subspan(clear_bytes, wire.size() - clear_bytes - kSuffixBytes),
      wire.subspan(wire.size() - kSuffixBytes, kIvBytes)};
}

void QyveilCheckAES256Wire(const std::vector<uint8_t>& encrypted,
                           const std::vector<uint8_t>& plain, size_t clear_bytes) {
  // Independent BoringSSL AEAD opening: verifies actual AES-256, the 128-bit
  // tag and authenticated clear codec header, not just a configuration flag.
  ASSERT_EQ(encrypted.size(), plain.size() + 16 + 12 + 2);
  ASSERT_GE(plain.size(), clear_bytes);
  const auto parts = QyveilSplitWire(std::span<const uint8_t>(encrypted), clear_bytes);
  ASSERT_TRUE(parts.has_value());
  ASSERT_EQ(encrypted[encrypted.size() - 2], 12);
  ASSERT_EQ(encrypted.back(), 0);
  auto provider = QyveilMediaProvider(23);
  auto key = provider->GetKey("public-frame-fixture")->GetKeySet(0)->encryption_key;
  ASSERT_EQ(key.size(), 32u);
  bssl::UniquePtr<EVP_AEAD_CTX> ctx(EVP_AEAD_CTX_new(
      EVP_aead_aes_256_gcm(), key.data(), key.size(), 16));
  ASSERT_NE(ctx, nullptr);
  std::vector<uint8_t> opened(encrypted.size());
  size_t length = 0;
  ASSERT_EQ(EVP_AEAD_CTX_open(ctx.get(), opened.data(), &length, opened.size(),
      parts->iv.data(), parts->iv.size(),
      parts->ciphertext.data(), parts->ciphertext.size(),
      parts->header.data(), parts->header.size()), 1);
  opened.resize(length);
  const auto expected = std::span<const uint8_t>(plain).subspan(clear_bytes);
  EXPECT_EQ(opened, std::vector<uint8_t>(expected.begin(), expected.end()));
}

void QyveilMediaRoundTrip(QMedia media, bool key_frame = false) {
  std::vector<uint8_t> plain(64, 0x37);
  auto encrypted = QyveilTransformMedia(
      media, QDirection::kSender, plain, QyveilMediaProvider(23), key_frame);
  ASSERT_TRUE(encrypted.has_value());
  EXPECT_NE(*encrypted, plain);
  QyveilCheckAES256Wire(*encrypted, plain,
      media == QMedia::kAudioFrame ? 1 : key_frame ? 10 : 3);
  auto opened = QyveilTransformMedia(
      media, QDirection::kReceiver, *encrypted, QyveilMediaProvider(23), key_frame);
  ASSERT_TRUE(opened.has_value());
  EXPECT_EQ(*opened, plain);
}

void QyveilMediaRejections(QMedia media) {
  const std::vector<uint8_t> plain(64, 0x37);
  auto encrypted = QyveilTransformMedia(
      media, QDirection::kSender, plain, QyveilMediaProvider(23));
  ASSERT_TRUE(encrypted.has_value());
  // Every negative check uses a fresh receiver to avoid failure lockout
  // disguising a later check as a successful rejection.
  for (size_t at : {size_t(0), size_t(15), encrypted->size() - 3}) {
    auto changed = *encrypted;
    changed[at] ^= 1; // clear authenticated header, payload, IV
    EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, changed,
                                     QyveilMediaProvider(23)).has_value());
  }
  auto bad_index = *encrypted;
  bad_index.back() = 1;
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, bad_index,
                                   QyveilMediaProvider(23)).has_value());
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, *encrypted,
                                   QyveilMediaProvider(29)).has_value());
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, *encrypted,
                                   QyveilMediaProvider(-1)).has_value());
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kSender, plain,
                                   QyveilMediaProvider(-1)).has_value());
  // Empty inputs must not be forwarded unprotected.
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kSender, {},
                                   QyveilMediaProvider(23)).has_value());
  EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, {},
                                   QyveilMediaProvider(23)).has_value());
  auto valid = QyveilTransformMedia(media, QDirection::kReceiver, *encrypted,
                                   QyveilMediaProvider(23));
  ASSERT_TRUE(valid.has_value());
  EXPECT_EQ(*valid, plain);
}

TEST(QyveilMediaFrames, AudioAES256RoundTrip) {
  QyveilMediaRoundTrip(QMedia::kAudioFrame);
}
TEST(QyveilMediaFrames, VideoDeltaAES256RoundTrip) {
  QyveilMediaRoundTrip(QMedia::kVideoFrame);
}
TEST(QyveilMediaFrames, VideoKeyAES256RoundTrip) {
  QyveilMediaRoundTrip(QMedia::kVideoFrame, true);
}
TEST(QyveilMediaFrames, AudioRejectsTamperWrongAndMissingKeys) {
  QyveilMediaRejections(QMedia::kAudioFrame);
}
TEST(QyveilMediaFrames, VideoRejectsTamperWrongAndMissingKeys) {
  QyveilMediaRejections(QMedia::kVideoFrame);
}
TEST(QyveilMediaFrames, TruncatedAudioAndVideoFramesAreDropped) {
  // Includes a one-byte encoded frame, previously read before trailer bounds
  // checks, and frames with a plausible IV length but no complete GCM tag.
  for (const auto media : {QMedia::kAudioFrame, QMedia::kVideoFrame}) {
    for (size_t length = 0; length < 31; ++length) {
      std::vector<uint8_t> truncated(length, 0x37);
      if (length >= 2) {
        truncated[length - 2] = 12;
        truncated[length - 1] = 0;
      }
      EXPECT_FALSE(QyveilTransformMedia(media, QDirection::kReceiver, truncated,
          QyveilMediaProvider(23)).has_value()) << "length=" << length;
    }
  }
}

}  // namespace
}  // namespace webrtc
