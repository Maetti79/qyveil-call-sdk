// Compile/link probe only. Not part of the production Expo module.
// Fixed public fixtures MUST NOT be reused for real calls.
#import <Foundation/Foundation.h>
#import <LiveKitWebRTC/LiveKitWebRTC.h>

extern "C" NSDictionary *QyveilCallSDKProbe(void) {
  LKRTCFrameCryptorKeyProvider *provider =
      [[LKRTCFrameCryptorKeyProvider alloc]
          initWithRatchetSalt:[@"qyveil-call-sdk-qualification" dataUsingEncoding:NSUTF8StringEncoding]
          ratchetWindowSize:0
          sharedKeyMode:NO
          uncryptedMagicBytes:nil
          failureTolerance:0
          keyRingSize:2
          discardFrameWhenCryptorNotReady:YES
          keyDerivationAlgorithm:LKRTCKeyDerivationAlgorithmHKDF
          keySize:256];
  if (!provider || ![LKRTCFrameCryptor class]) {
    @throw [NSException exceptionWithName:@"QyveilSDKProbeFailed"
                                reason:@"Required native SDK object unavailable"
                              userInfo:nil];
  }
  NSData *fixture = [NSMutableData dataWithLength:32];
  [provider setKey:fixture withIndex:0 forParticipant:@"qualification-only"];
  NSData *exported = [provider exportKey:@"qualification-only" withIndex:0];
  NSData *ratcheted = [provider ratchetKey:@"qualification-only" withIndex:0];
  if (exported.length != 32 || ratcheted.length != 32 ||
      [fixture isEqualToData:ratcheted]) {
    @throw [NSException exceptionWithName:@"QyveilSDKProbeFailed"
                                reason:@"Native key-provider qualification failed"
                              userInfo:nil];
  }
  return @{
    @"explicitKeySizeConstructor": @YES,
    @"requestedKeyBits": @256,
    @"mediaFramesTested": @NO,
    @"releaseReady": @NO
  };
}
