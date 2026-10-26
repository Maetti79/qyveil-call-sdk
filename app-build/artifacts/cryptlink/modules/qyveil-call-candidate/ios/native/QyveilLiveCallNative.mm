// Experimental foreground-only media bridge. No Jitsi headers in this unit.
#import "QyveilLiveCallNative.h"
#import <AVFoundation/AVFoundation.h>
#include <string.h>
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
#import <LiveKitWebRTC/LiveKitWebRTC.h>

static void (^QyveilCallEvent)(NSDictionary *);
static void QEmit(NSDictionary *event) {
  dispatch_async(dispatch_get_main_queue(), ^{ if (QyveilCallEvent) QyveilCallEvent(event); });
}
@interface QyveilCallVideo : UIView
@property(nonatomic) BOOL remote;
@property(nonatomic,strong) LKRTCMTLVideoView *renderer;
@property(nonatomic,strong) LKRTCVideoTrack *track;
- (void)attach:(LKRTCVideoTrack *)track;
@end
@interface QyveilLiveCall : NSObject<LKRTCPeerConnectionDelegate,LKRTCFrameCryptorDelegate>
@property(nonatomic,strong) LKRTCPeerConnectionFactory *factory;
@property(nonatomic,strong) LKRTCPeerConnection *pc;
@property(nonatomic,strong) LKRTCFrameCryptorKeyProvider *keys;
@property(nonatomic,strong) NSMutableArray<LKRTCFrameCryptor *> *cryptors;
@property(nonatomic,strong) LKRTCAudioTrack *audio;
@property(nonatomic,strong) LKRTCVideoTrack *video;
@property(nonatomic,strong) LKRTCVideoTrack *remoteVideo;
@property(nonatomic,strong) LKRTCCameraVideoCapturer *capturer;
@property(nonatomic,strong) NSHashTable<QyveilCallVideo *> *views;
@property(nonatomic) BOOL caller, videoMode, installed, activated, connected, muted, cameraOn;
@property(nonatomic) NSUInteger receivers, generation;
@property(nonatomic,copy) NSString *callID;
- (void)stop;
- (void)render;
- (void)command:(NSDictionary *)value done:(void (^)(NSDictionary *, NSString *))done;
@end
static QyveilLiveCall *QOwner(void) {
  static QyveilLiveCall *owner;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ owner=[QyveilLiveCall new]; owner.views=[NSHashTable weakObjectsHashTable]; });
  return owner;
}
@implementation QyveilCallVideo
- (instancetype)initWithFrame:(CGRect)frame {
  if ((self=[super initWithFrame:frame])) {
    self.renderer=[[LKRTCMTLVideoView alloc] initWithFrame:self.bounds];
    self.renderer.videoContentMode=UIViewContentModeScaleAspectFit;
    self.renderer.autoresizingMask=UIViewAutoresizingFlexibleWidth|UIViewAutoresizingFlexibleHeight;
    [self addSubview:self.renderer];
    [QOwner().views addObject:self];
  }
  return self;
}
- (void)attach:(LKRTCVideoTrack *)track {
  if (_track==track) return;
  [_track removeRenderer:self.renderer]; _track=track;
  [_track addRenderer:self.renderer];
}
- (void)dealloc { [_track removeRenderer:_renderer]; }
@end

@implementation QyveilLiveCall
- (instancetype)init {
  if ((self=[super init])) {
    // Native shutdown cannot depend on a JS callback before iOS suspends it.
    NSNotificationCenter *center=NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(protectionStop:)
        name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:self selector:@selector(protectionStop:)
        name:UIApplicationProtectedDataWillBecomeUnavailable object:nil];
    [center addObserver:self selector:@selector(captureChanged:)
        name:UIScreenCapturedDidChangeNotification object:nil];
    [center addObserver:self selector:@selector(protectionStop:)
        name:UIApplicationUserDidTakeScreenshotNotification object:nil];
    [center addObserver:self selector:@selector(audioInterrupted:)
        name:AVAudioSessionInterruptionNotification object:nil];
    [center addObserver:self selector:@selector(protectionStop:)
        name:AVAudioSessionMediaServicesWereResetNotification object:nil];
  }
  return self;
}
- (void)protectionStop:(NSNotification *)notification {
  dispatch_async(dispatch_get_main_queue(), ^{ if (self.callID.length) [self fail]; });
}
- (void)captureChanged:(NSNotification *)notification {
  if (UIScreen.mainScreen.isCaptured) [self protectionStop:notification];
}
- (void)audioInterrupted:(NSNotification *)notification {
  if ([notification.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue]==AVAudioSessionInterruptionTypeBegan) {
    [self protectionStop:notification];
  }
}
- (void)render {
  for (QyveilCallVideo *view in self.views) [view attach:view.remote?self.remoteVideo:self.video];
}
- (void)stop {
  self.generation++;
  self.activated=NO; self.installed=NO; self.connected=NO;
  self.audio.isEnabled=NO; self.video.isEnabled=NO;
  [self.capturer stopCapture];
  self.pc.delegate=nil; [self.pc close];
  self.pc=nil; self.audio=nil; self.video=nil; self.remoteVideo=nil; self.capturer=nil;
  self.callID=nil;
  self.cryptors=nil; self.keys=nil; self.factory=nil; self.receivers=0;
  [self render];
  NSError *ignored=nil;
  [[AVAudioSession sharedInstance] setActive:NO
      withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:&ignored];
}
- (void)fail {
  NSString *callID=self.callID?:@"";
  [self stop]; QEmit(@{@"type":@"failure",@"callId":callID,@"reason":@"media-protection-or-connection"});
}
- (NSString *)participant:(BOOL)outgoing kind:(NSString *)kind {
  BOOL initiator=outgoing?self.caller:!self.caller;
  return [NSString stringWithFormat:@"%@-%@",initiator?@"caller":@"callee",kind];
}
- (void)attachSender:(LKRTCRtpSender *)sender kind:(NSString *)kind {
  LKRTCFrameCryptor *cryptor=[[LKRTCFrameCryptor alloc] initWithFactory:self.factory
      rtpSender:sender participantId:[self participant:YES kind:kind]
      algorithm:LKRTCCryptorAlgorithmAesGcm keyProvider:self.keys];
  if (!cryptor) { [self fail]; return; }
  cryptor.enabled=YES; cryptor.keyIndex=0; cryptor.delegate=self;
  [self.cryptors addObject:cryptor];
}
- (void)prepare:(NSDictionary *)value done:(void (^)(NSDictionary *,NSString *))done {
  if (self.pc) { done(nil,@"call-already-running"); return; }
  NSString *mode=value[@"mode"];
  NSString *callID=value[@"callId"];
  if (![@[@"audio",@"video"] containsObject:mode] || ![value[@"caller"] isKindOfClass:NSNumber.class] ||
      ![callID isKindOfClass:NSString.class] || callID.length!=32 ||
      ![value[@"iceServers"] isKindOfClass:NSArray.class] || [value[@"iceServers"] count]>8) {
    done(nil,@"invalid-call-configuration"); return;
  }
  self.caller=[value[@"caller"] boolValue]; self.videoMode=[mode isEqual:@"video"];
  self.callID=callID;
  self.muted=NO; self.cameraOn=self.videoMode;
  NSUInteger generation=++self.generation;
  void (^create)(BOOL)=^(BOOL allowed) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (generation!=self.generation) { done(nil,@"call-cancelled"); return; }
      if (!allowed) { done(nil,@"microphone-or-camera-permission-denied"); return; }
      NSMutableArray *servers=[NSMutableArray new];
      for (NSDictionary *server in value[@"iceServers"]) {
        if (![server isKindOfClass:NSDictionary.class]) { done(nil,@"invalid-ice"); return; }
        id urls=server[@"urls"];
        if ([urls isKindOfClass:NSString.class]) urls=@[urls];
        if (![urls isKindOfClass:NSArray.class] || [urls count]>8) { done(nil,@"invalid-ice"); return; }
        for (id url in urls) if (![url isKindOfClass:NSString.class] ||
            !([url hasPrefix:@"stun:"] || [url hasPrefix:@"turn:"] || [url hasPrefix:@"turns:"])) {
          done(nil,@"invalid-ice"); return;
        }
        [servers addObject:[[LKRTCIceServer alloc] initWithURLStrings:urls
            username:[server[@"username"] isKindOfClass:NSString.class]?server[@"username"]:@""
            credential:[server[@"credential"] isKindOfClass:NSString.class]?server[@"credential"]:@""]];
      }
      LKRTCConfiguration *configuration=[LKRTCConfiguration new];
      configuration.sdpSemantics=LKRTCSdpSemanticsUnifiedPlan;
      configuration.iceServers=servers;
      self.factory=[[LKRTCPeerConnectionFactory alloc]
          initWithEncoderFactory:[LKRTCDefaultVideoEncoderFactory new]
          decoderFactory:[LKRTCDefaultVideoDecoderFactory new]];
      self.keys=[[LKRTCFrameCryptorKeyProvider alloc]
          initWithRatchetSalt:[@"qyveil-call-frame-v1" dataUsingEncoding:NSUTF8StringEncoding]
          ratchetWindowSize:0 sharedKeyMode:NO uncryptedMagicBytes:nil
          failureTolerance:0 keyRingSize:2 discardFrameWhenCryptorNotReady:YES
          keyDerivationAlgorithm:LKRTCKeyDerivationAlgorithmHKDF keySize:256];
      self.cryptors=[NSMutableArray new];
      LKRTCMediaConstraints *constraints=[[LKRTCMediaConstraints alloc]
          initWithMandatoryConstraints:nil optionalConstraints:nil];
      self.pc=[self.factory peerConnectionWithConfiguration:configuration constraints:constraints delegate:self];
      LKRTCAudioSource *source=[self.factory audioSourceWithConstraints:constraints];
      self.audio=[self.factory audioTrackWithSource:source trackId:@"qyveil-audio"];
      self.audio.isEnabled=NO;
      LKRTCRtpSender *sender=[self.pc addTrack:self.audio streamIds:@[@"qyveil-live"]];
      if (!self.pc || !self.keys || !sender) { [self stop]; done(nil,@"media-creation-failed"); return; }
      [self attachSender:sender kind:@"audio"];
      if (self.videoMode) {
        LKRTCVideoSource *videoSource=[self.factory videoSource];
        self.video=[self.factory videoTrackWithSource:videoSource trackId:@"qyveil-video"];
        self.video.isEnabled=NO;
        self.capturer=[[LKRTCCameraVideoCapturer alloc] initWithDelegate:videoSource];
        LKRTCRtpSender *videoSender=[self.pc addTrack:self.video streamIds:@[@"qyveil-live"]];
        if (!videoSender) { [self stop]; done(nil,@"video-creation-failed"); return; }
        [self attachSender:videoSender kind:@"video"];
      }
      if (!self.pc || self.cryptors.count!=(self.videoMode?2:1)) {
        [self stop]; done(nil,@"frame-protection-unavailable"); return;
      }
      [self render]; done(@{@"prepared":@YES},nil);
    });
  };
  [[AVAudioSession sharedInstance] requestRecordPermission:^(BOOL granted) {
    if (!granted || !self.videoMode) { create(granted); return; }
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:create];
  }];
}
- (void)startCamera {
  if (!self.capturer || !self.activated) return;
  NSArray<AVCaptureDevice *> *devices=[LKRTCCameraVideoCapturer captureDevices];
  AVCaptureDevicePosition position=self.capturer.captureSession.inputs.count ?
      ((AVCaptureDeviceInput *)self.capturer.captureSession.inputs.firstObject).device.position :
      AVCaptureDevicePositionUnspecified;
  AVCaptureDevice *chosen=nil;
  for (AVCaptureDevice *device in devices) {
    if ((position==AVCaptureDevicePositionFront && device.position==AVCaptureDevicePositionBack) ||
        (position!=AVCaptureDevicePositionFront && device.position==AVCaptureDevicePositionFront)) chosen=device;
  }
  if (!chosen) chosen=devices.firstObject;
  if (!chosen) { [self fail]; return; }
  AVCaptureDeviceFormat *best=nil;
  for (AVCaptureDeviceFormat *format in [LKRTCCameraVideoCapturer supportedFormatsForDevice:chosen]) {
    CMVideoDimensions dimensions=CMVideoFormatDescriptionGetDimensions(format.formatDescription);
    if (dimensions.width<=1280 && dimensions.width>=640 &&
        (!best || dimensions.width>CMVideoFormatDescriptionGetDimensions(best.formatDescription).width)) best=format;
  }
  if (!chosen || !best) { [self fail]; return; }
  double maxFPS=0;
  for (AVFrameRateRange *range in best.videoSupportedFrameRateRanges) maxFPS=MAX(maxFPS,range.maxFrameRate);
  NSUInteger generation=self.generation;
  [self.capturer startCaptureWithDevice:chosen format:best fps:(NSInteger)MIN(24,maxFPS)
      completionHandler:^(NSError *error) {
        if (error) dispatch_async(dispatch_get_main_queue(), ^{
          if (generation==self.generation) [self fail];
        });
      }];
}
- (void)command:(NSDictionary *)value done:(void (^)(NSDictionary *,NSString *))done {
  NSString *action=value[@"action"];
  NSString *requestedID=value[@"callId"];
  if (![action isEqual:@"prepare"] && [requestedID isKindOfClass:NSString.class] &&
      requestedID.length>0 && ![requestedID isEqual:self.callID]) {
    done(nil,@"retired-call"); return;
  }
  if ([action isEqual:@"stop"]) { [self stop]; done(@{},nil); return; }
  if ([action isEqual:@"prepare"]) { [self prepare:value done:done]; return; }
  if (!self.pc) { done(nil,@"no-active-call"); return; }
  if ([action isEqual:@"offer"] || [action isEqual:@"answer"]) {
    LKRTCPeerConnection *pc=self.pc;
    void (^description)(LKRTCSessionDescription *,NSError *)=^(LKRTCSessionDescription *sdp,NSError *error) {
      if (error || !sdp || pc!=self.pc) { done(nil,@"sdp-failed"); return; }
      [pc setLocalDescription:sdp completionHandler:^(NSError *failure) {
        if (failure || pc!=self.pc) done(nil,@"sdp-failed");
        else done(@{@"sdp":sdp.sdp},nil);
      }];
    };
    LKRTCMediaConstraints *constraints=[[LKRTCMediaConstraints alloc] initWithMandatoryConstraints:nil optionalConstraints:nil];
    if ([action isEqual:@"offer"]) [pc offerForConstraints:constraints completionHandler:description];
    else [pc answerForConstraints:constraints completionHandler:description];
    return;
  }
  if ([action isEqual:@"remote"]) {
    NSString *sdp=value[@"sdp"], *type=value[@"type"];
    if (![sdp isKindOfClass:NSString.class] || sdp.length>16000 || ![@[@"offer",@"answer"] containsObject:type]) {
      done(nil,@"invalid-sdp"); return;
    }
    LKRTCPeerConnection *pc=self.pc;
    [pc setRemoteDescription:[[LKRTCSessionDescription alloc]
        initWithType:[type isEqual:@"offer"]?LKRTCSdpTypeOffer:LKRTCSdpTypeAnswer sdp:sdp]
        completionHandler:^(NSError *error) {
          dispatch_async(dispatch_get_main_queue(), ^{
            done(error||pc!=self.pc?nil:@{},error||pc!=self.pc?@"remote-sdp-failed":nil);
          });
        }];
    return;
  }
  if ([action isEqual:@"candidate"]) {
    NSDictionary *c=value[@"candidate"];
    if (![c isKindOfClass:NSDictionary.class] || ![c[@"candidate"] isKindOfClass:NSString.class] ||
        [c[@"candidate"] length]>2048 || ![c[@"sdpMLineIndex"] isKindOfClass:NSNumber.class]) {
      done(nil,@"invalid-ice"); return;
    }
    [self.pc addIceCandidate:[[LKRTCIceCandidate alloc] initWithSdp:c[@"candidate"]
        sdpMLineIndex:[c[@"sdpMLineIndex"] intValue]
        sdpMid:[c[@"sdpMid"] isKindOfClass:NSString.class]?c[@"sdpMid"]:nil]
        completionHandler:^(NSError *error) { done(error?nil:@{},error?@"ice-failed":nil); }];
    return;
  }
  if ([action isEqual:@"install"]) {
    NSDictionary *keys=value[@"keys"];
    NSArray *names=@[@"caller-audio",@"callee-audio",@"caller-video",@"callee-video"];
    if (self.installed || ![keys isKindOfClass:NSDictionary.class] || keys.count!=4) {
      done(nil,@"invalid-keys"); return;
    }
    NSMutableDictionary *validated=[NSMutableDictionary new];
    for (NSString *name in names) {
      NSString *hex=keys[name];
      if (![hex isKindOfClass:NSString.class] || hex.length!=64 ||
          [hex rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]].location!=NSNotFound) {
        done(nil,@"invalid-keys"); return;
      }
      NSMutableData *bytes=[NSMutableData dataWithLength:32];
      for (NSUInteger i=0;i<32;i++) {
        unsigned int byte=0; [[NSScanner scannerWithString:[hex substringWithRange:NSMakeRange(i*2,2)]] scanHexInt:&byte];
        ((uint8_t *)bytes.mutableBytes)[i]=(uint8_t)byte;
      }
      validated[name]=bytes;
    }
    for (NSString *name in names) {
      NSMutableData *bytes=validated[name];
      [self.keys setKey:bytes withIndex:0 forParticipant:name];
      memset(bytes.mutableBytes,0,bytes.length);
    }
    self.installed=YES; done(@{@"installed":@YES},nil); return;
  }
  if ([action isEqual:@"activate"]) {
    if (!self.installed || self.receivers!=(self.videoMode?2:1) ||
        self.cryptors.count!=(self.videoMode?4:2)) {
      done(nil,@"incomplete-frame-protection"); return;
    }
    NSError *error=nil; AVAudioSession *session=[AVAudioSession sharedInstance];
    [session setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeVoiceChat
        options:AVAudioSessionCategoryOptionAllowBluetooth error:&error];
    if (!error) [session setActive:YES error:&error];
    if (!error) [session overrideOutputAudioPort:self.videoMode?AVAudioSessionPortOverrideSpeaker:AVAudioSessionPortOverrideNone error:&error];
    if (error) { done(nil,@"audio-session-failed"); return; }
    self.activated=YES; self.audio.isEnabled=!self.muted;
    self.video.isEnabled=self.cameraOn;
    if (self.videoMode && self.cameraOn) [self startCamera];
    if (self.connected) QEmit(@{@"type":@"connected",@"callId":self.callID});
    done(@{@"active":@YES,@"connected":@(self.connected)},nil); return;
  }
  if ([action isEqual:@"speaker"]) {
    if (!self.activated || ![value[@"enabled"] isKindOfClass:NSNumber.class]) {
      done(nil,@"audio-output-unavailable"); return;
    }
    NSError *error=nil;
    [[AVAudioSession sharedInstance] overrideOutputAudioPort:[value[@"enabled"] boolValue]?AVAudioSessionPortOverrideSpeaker:AVAudioSessionPortOverrideNone error:&error];
    if (error) { done(nil,@"audio-output-failed"); return; }
  } else if ([action isEqual:@"mute"]) {
    self.muted=[value[@"muted"] boolValue]; self.audio.isEnabled=self.activated&&!self.muted;
  } else if ([action isEqual:@"camera"]) {
    self.cameraOn=[value[@"enabled"] boolValue]; self.video.isEnabled=self.activated&&self.cameraOn;
    if (!self.cameraOn) [self.capturer stopCapture]; else [self startCamera];
  } else if ([action isEqual:@"switch"]) {
    if (self.cameraOn) [self startCamera];
  } else { done(nil,@"invalid-call-command"); return; }
  done(@{},nil);
}
- (void)peerConnection:(LKRTCPeerConnection *)pc didAddReceiver:(LKRTCRtpReceiver *)receiver streams:(NSArray<LKRTCMediaStream *> *)streams {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (pc!=self.pc) return;
    NSString *kind=receiver.track.kind;
    if (![@[@"audio",@"video"] containsObject:kind] || ([kind isEqual:@"video"]&&!self.videoMode)) { [self fail]; return; }
    LKRTCFrameCryptor *cryptor=[[LKRTCFrameCryptor alloc] initWithFactory:self.factory
        rtpReceiver:receiver participantId:[self participant:NO kind:kind]
        algorithm:LKRTCCryptorAlgorithmAesGcm keyProvider:self.keys];
    if (!cryptor) { [self fail]; return; }
    cryptor.keyIndex=0; cryptor.enabled=YES; cryptor.delegate=self;
    [self.cryptors addObject:cryptor]; self.receivers++;
    if ([kind isEqual:@"video"]) { self.remoteVideo=(LKRTCVideoTrack *)receiver.track; [self render]; }
  });
}
- (void)peerConnection:(LKRTCPeerConnection *)pc didChangeConnectionState:(LKRTCPeerConnectionState)state {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (pc!=self.pc) return;
    if (state==LKRTCPeerConnectionStateConnected) {
      self.connected=YES;
      if (self.activated) QEmit(@{@"type":@"connected",@"callId":self.callID});
    } else if (state==LKRTCPeerConnectionStateFailed || state==LKRTCPeerConnectionStateDisconnected) [self fail];
  });
}
- (void)peerConnection:(LKRTCPeerConnection *)pc didGenerateIceCandidate:(LKRTCIceCandidate *)candidate {
  if (pc!=self.pc) return;
  QEmit(@{@"type":@"candidate",@"callId":self.callID,@"candidate":@{@"candidate":candidate.sdp,
      @"sdpMid":candidate.sdpMid?:@"",@"sdpMLineIndex":@(candidate.sdpMLineIndex)}});
}
- (void)frameCryptor:(LKRTCFrameCryptor *)cryptor didStateChangeWithParticipantId:(NSString *)participantId withState:(LKRTCFrameCryptorState)state {
  if (state==LKRTCFrameCryptorStateEncryptionFailed || state==LKRTCFrameCryptorStateDecryptionFailed ||
      state==LKRTCFrameCryptorStateMissingKey || state==LKRTCFrameCryptorStateInternalError) {
    dispatch_async(dispatch_get_main_queue(), ^{ if ([self.cryptors containsObject:cryptor]) [self fail]; });
  }
}
- (void)peerConnection:(LKRTCPeerConnection *)pc didChangeSignalingState:(LKRTCSignalingState)state {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didAddStream:(LKRTCMediaStream *)stream {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didRemoveStream:(LKRTCMediaStream *)stream {}
- (void)peerConnectionShouldNegotiate:(LKRTCPeerConnection *)pc {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didChangeIceConnectionState:(LKRTCIceConnectionState)state {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didChangeIceGatheringState:(LKRTCIceGatheringState)state {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didRemoveIceCandidates:(NSArray<LKRTCIceCandidate *> *)candidates {}
- (void)peerConnection:(LKRTCPeerConnection *)pc didOpenDataChannel:(LKRTCDataChannel *)channel { [channel close]; }
@end
#endif

void QyveilLiveCallSetHandler(void (^handler)(NSDictionary *)) {
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
  QyveilCallEvent=[handler copy];
#endif
}
void QyveilLiveCallCommand(NSDictionary *command, void (^completion)(NSDictionary *,NSString *)) {
  dispatch_async(dispatch_get_main_queue(), ^{
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
    @try { [QOwner() command:command done:completion]; }
    @catch (NSException *exception) { [QOwner() stop]; completion(nil,@"native-call-failed"); }
#else
    completion(nil,@"call-sdk-not-included");
#endif
  });
}
UIView *QyveilLiveCallVideoView(BOOL remote) {
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
  QyveilCallVideo *view=[[QyveilCallVideo alloc] initWithFrame:CGRectZero];
  view.remote=remote; [QOwner() render]; return view;
#else
  return [UIView new];
#endif
}
