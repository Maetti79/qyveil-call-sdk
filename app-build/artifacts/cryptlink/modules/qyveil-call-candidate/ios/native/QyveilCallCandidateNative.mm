#import "QyveilCallCandidateNative.h"
#include <string.h>
#if QYVEIL_CALL_SDK_CANDIDATE
#import <LiveKitWebRTC/LiveKitWebRTC.h>
// Do not import Jitsi's WebRTC headers in this translation unit: both SDKs
// expose RTC_OBJC_TYPE macros, and LiveKit's prefix rewrites Jitsi interfaces.
// Verify the existing SDK's class through Foundation's runtime lookup instead.
#endif

#if QYVEIL_CALL_SDK_CANDIDATE
// Public, fixed test fixtures only. Never use this provider for a real call.
static LKRTCFrameCryptorKeyProvider *QyveilFixtureProvider(void) {
  return [[LKRTCFrameCryptorKeyProvider alloc]
      initWithRatchetSalt:[@"qyveil-call-sdk-qualification" dataUsingEncoding:NSUTF8StringEncoding]
      ratchetWindowSize:0 sharedKeyMode:NO uncryptedMagicBytes:nil
      failureTolerance:0 keyRingSize:2 discardFrameWhenCryptorNotReady:YES
      keyDerivationAlgorithm:LKRTCKeyDerivationAlgorithmHKDF keySize:256];
}

static NSString *QyveilFixtureHex(NSData *data) {
  NSMutableString *result = [NSMutableString stringWithCapacity:data.length * 2];
  const unsigned char *bytes = (const unsigned char *)data.bytes;
  for (NSUInteger i = 0; i < data.length; i++) [result appendFormat:@"%02x", bytes[i]];
  return result;
}

// Exercise the shipped SDK's packet primitive with independent sender/receiver
// providers. This is NOT the RTP/codec frame-transformer test.
static NSDictionary<NSString *, id> *QyveilPacketQualification(void) {
  LKRTCFrameCryptorKeyProvider *sender = QyveilFixtureProvider();
  LKRTCFrameCryptorKeyProvider *receiver = QyveilFixtureProvider();
  NSMutableData *key = [NSMutableData dataWithLength:32];
  memset(key.mutableBytes, 23, key.length);
  NSString *participant = @"qualification-only";
  [sender setKey:key withIndex:0 forParticipant:participant];
  [receiver setKey:key withIndex:0 forParticipant:participant];
  LKRTCDataPacketCryptor *tx = [[LKRTCDataPacketCryptor alloc]
      initWithAlgorithm:LKRTCCryptorAlgorithmAesGcm keyProvider:sender];
  LKRTCDataPacketCryptor *rx = [[LKRTCDataPacketCryptor alloc]
      initWithAlgorithm:LKRTCCryptorAlgorithmAesGcm keyProvider:receiver];
  NSData *plain = [@"Qyveil native AES-256 packet fixture" dataUsingEncoding:NSUTF8StringEncoding];
  LKRTCEncryptedPacket *packet = [tx encrypt:participant keyIndex:0 data:plain];
  if (!sender || !receiver || !tx || !rx || !packet || packet.iv.length != 12 ||
      packet.data.length != plain.length + 16 || packet.keyIndex != 0) {
    return @{@"packetFixtureVersion": @1, @"packetRoundTripPassed": @NO};
  }
  BOOL roundTrip = [[rx decrypt:participant encryptedPacket:packet] isEqualToData:plain] &&
                   ![packet.data isEqualToData:plain];
  NSMutableData *changed = [packet.data mutableCopy];
  ((unsigned char *)changed.mutableBytes)[0] ^= 1;
  LKRTCEncryptedPacket *tampered = [[LKRTCEncryptedPacket alloc]
      initWithData:changed iv:packet.iv keyIndex:packet.keyIndex];
  BOOL tamperRejected = [rx decrypt:participant encryptedPacket:tampered] == nil;
  NSMutableData *iv = [packet.iv mutableCopy];
  ((unsigned char *)iv.mutableBytes)[0] ^= 1;
  LKRTCEncryptedPacket *wrongIV = [[LKRTCEncryptedPacket alloc]
      initWithData:packet.data iv:iv keyIndex:packet.keyIndex];
  BOOL ivRejected = [rx decrypt:participant encryptedPacket:wrongIV] == nil;
  LKRTCEncryptedPacket *wrongIndex = [[LKRTCEncryptedPacket alloc]
      initWithData:packet.data iv:packet.iv keyIndex:1];
  BOOL indexRejected = [rx decrypt:participant encryptedPacket:wrongIndex] == nil;
  BOOL missingRejected = [rx decrypt:@"missing-fixture" encryptedPacket:packet] == nil &&
      [tx encrypt:@"missing-fixture" keyIndex:0 data:plain] == nil;
  NSMutableData *wrongKey = [NSMutableData dataWithLength:32];
  memset(wrongKey.mutableBytes, 29, wrongKey.length);
  [receiver setKey:wrongKey withIndex:0 forParticipant:participant];
  BOOL wrongRejected = [rx decrypt:participant encryptedPacket:packet] == nil;
  // A negative test must not pass merely because the receiver is broken.
  [receiver setKey:key withIndex:0 forParticipant:participant];
  BOOL recovered = [[rx decrypt:participant encryptedPacket:packet] isEqualToData:plain];
  return @{
    @"packetFixtureVersion": @1,
    @"packetRoundTripPassed": @(roundTrip && recovered),
    @"packetTamperRejected": @(tamperRejected),
    @"packetIVRejected": @(ivRejected),
    @"packetKeyIndexRejected": @(indexRejected),
    @"packetMissingKeyRejected": @(missingRejected),
    @"packetWrongKeyRejected": @(wrongRejected),
    // Only ciphertext from the public fixture crosses the bridge. JS verifies
    // it independently with AES-256/HKDF, not merely a requested-size flag.
    @"packetFixtureCiphertext": QyveilFixtureHex(packet.data),
    @"packetFixtureIV": QyveilFixtureHex(packet.iv)
  };
}
#endif

NSDictionary<NSString *, id> *QyveilCallCandidateStatus(void) {
  return @{
    @"qualificationVersion": @2,
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
    @"experimentalCallsIncluded": @YES,
#else
    @"experimentalCallsIncluded": @NO,
#endif
#if QYVEIL_CALL_SDK_CANDIDATE
    @"sdkIncluded": @YES,
#else
    @"sdkIncluded": @NO,
#endif
    @"callsAvailable": @NO,
    @"releaseReady": @NO
  };
}

NSDictionary<NSString *, id> *QyveilRunCallCandidateQualification(void) {
#if QYVEIL_CALL_SDK_CANDIDATE
  // Synthetic fixtures only. This API cannot accept/export real call keys.
  @try {
    LKRTCFrameCryptorKeyProvider *provider =
        [[LKRTCFrameCryptorKeyProvider alloc]
          initWithRatchetSalt:[@"qyveil-call-sdk-qualification" dataUsingEncoding:NSUTF8StringEncoding]
          ratchetWindowSize:0 sharedKeyMode:NO uncryptedMagicBytes:nil
          failureTolerance:0 keyRingSize:2 discardFrameWhenCryptorNotReady:YES
          keyDerivationAlgorithm:LKRTCKeyDerivationAlgorithmHKDF keySize:256];
    NSData *fixture = [NSMutableData dataWithLength:32];
    [provider setKey:fixture withIndex:0 forParticipant:@"qualification-only"];
    NSData *exported = [provider exportKey:@"qualification-only" withIndex:0];
    NSData *ratcheted = [provider ratchetKey:@"qualification-only" withIndex:0];
    Class messageSDKFactory = NSClassFromString(@"RTCPeerConnectionFactory");
    Class callSDKFactory = [LKRTCPeerConnectionFactory class];
    BOOL distinctClasses = messageSDKFactory != Nil && callSDKFactory != Nil &&
                           messageSDKFactory != callSDKFactory;
    BOOL passed = provider && [exported isEqualToData:fixture] && ratcheted.length == 32 &&
                  ![fixture isEqualToData:ratcheted] && distinctClasses &&
                  [LKRTCFrameCryptor class] != Nil;
    NSMutableDictionary<NSString *, id> *result = [@{
             @"qualificationVersion": @2,
             @"sdkIncluded": @YES, @"keyProviderFixturePassed": @(passed),
             @"distinctSDKClasses": @(distinctClasses), @"requestedKeyBits": @256,
             @"mediaFramesTested": @NO, @"callsAvailable": @NO, @"releaseReady": @NO
    } mutableCopy];
    [result addEntriesFromDictionary:QyveilPacketQualification()];
    return result;
  } @catch (NSException *exception) {
    // No exception detail, key material or native internals crosses the bridge.
    return @{@"sdkIncluded": @YES, @"keyProviderFixturePassed": @NO,
             @"callsAvailable": @NO, @"releaseReady": @NO};
  }
#else
  return @{@"sdkIncluded": @NO, @"keyProviderFixturePassed": @NO,
           @"callsAvailable": @NO, @"releaseReady": @NO};
#endif
}
