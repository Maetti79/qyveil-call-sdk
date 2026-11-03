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
@property(nonatomic,strong) LKRTCAudioTrack *remoteAudio;
@property(nonatomic,strong) LKRTCAudioSessionConfiguration *previousAudioConfiguration;
@property(nonatomic,strong) LKRTCVideoTrack *video;
@property(nonatomic,strong) LKRTCVideoTrack *remoteVideo;
@property(nonatomic,strong) LKRTCCameraVideoCapturer *capturer;
@property(nonatomic,strong) NSHashTable<QyveilCallVideo *> *views;
@property(nonatomic) BOOL caller, videoMode, installed, activated, connected, muted, cameraOn;
@property(nonatomic) BOOL cameraBusy, cameraCapturing, audioSessionActive;
@property(nonatomic) BOOL systemManaged, systemAudioActive;
@property(nonatomic) AVCaptureDevicePosition cameraPosition, capturingPosition;
@property(nonatomic) NSUInteger receivers, generation;
@property(nonatomic,copy) NSString *callID;
- (void)stop;
- (void)render;
- (void)reconcileCamera;
- (BOOL)ensureAudioPlayout;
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
    [center addObserver:self selector:@selector(captureChanged:)
        name:@"QyveilCaptureProtectionChanged" object:nil];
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
  if ([notification.name isEqualToString:UIApplicationUserDidTakeScreenshotNotification] &&
      [NSUserDefaults.standardUserDefaults boolForKey:@"Qyveil.captureProtectionDisabled.v1"]) return;
  dispatch_async(dispatch_get_main_queue(), ^{ if (self.callID.length) [self fail]; });
}
- (void)captureChanged:(NSNotification *)notification {
  if (![NSUserDefaults.standardUserDefaults boolForKey:@"Qyveil.captureProtectionDisabled.v1"] &&
      UIScreen.mainScreen.isCaptured) [self protectionStop:notification];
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
  self.audio.isEnabled=NO; self.remoteAudio.isEnabled=NO; self.video.isEnabled=NO;
  self.cameraBusy=NO; self.cameraCapturing=NO;
  [self.capturer stopCapture];
  LKRTCAudioSession *audioSession=[LKRTCAudioSession sharedInstance];
  audioSession.isAudioEnabled=NO;
  self.pc.delegate=nil; [self.pc close];
  self.pc=nil; self.audio=nil; self.remoteAudio=nil; self.video=nil; self.remoteVideo=nil; self.capturer=nil;
  self.callID=nil;
  self.cryptors=nil; self.keys=nil; self.factory=nil; self.receivers=0;
  [self render];
  if (self.audioSessionActive) {
    [audioSession lockForConfiguration];
    NSError *ignored=nil;
    [audioSession setActive:NO error:&ignored];
    [audioSession unlockForConfiguration];
    self.audioSessionActive=NO;
  }
  audioSession.useManualAudio=NO;
  if (self.previousAudioConfiguration) {
    [LKRTCAudioSessionConfiguration setWebRTCConfiguration:self.previousAudioConfiguration];
    self.previousAudioConfiguration=nil;
  }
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
- (BOOL)ensureAudioPlayout {
  // Session activation / inbound RTP levels do not imply ADM playout.
  // The explicit factory initializer exposes this same platform-default ADM.
  // Never start output before the protected call has been activated.
  if (!self.activated || !self.installed || (self.systemManaged && !self.systemAudioActive)) return NO;
  LKRTCAudioDeviceModule *device=self.factory.audioDeviceModule;
  if (!device) return NO;
  // These SDK methods serialize on its worker thread. Do not hold the audio
  // session configuration lock here: ADM initialization also takes that lock.
  if (!device.isPlayoutInitialized && [device initPlayout]!=0) return NO;
  if (!device.playing && [device startPlayout]!=0) return NO;
  return device.playing;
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
  self.systemManaged=[value[@"systemManaged"] boolValue];
  self.systemAudioActive=self.systemManaged && [value[@"systemAudioActive"] boolValue];
  self.callID=callID;
  self.muted=NO; self.cameraOn=self.videoMode;
  self.cameraPosition=AVCaptureDevicePositionFront;
  self.cameraBusy=NO; self.cameraCapturing=NO;
  // The ADM reapplies this configuration when its audio unit starts. A port
  // override alone, issued before that startup, is not a persistent route policy.
  self.previousAudioConfiguration=[LKRTCAudioSessionConfiguration webRTCConfiguration];
  LKRTCAudioSessionConfiguration *audioConfiguration=[LKRTCAudioSessionConfiguration new];
  audioConfiguration.category=AVAudioSessionCategoryPlayAndRecord;
  audioConfiguration.mode=self.videoMode?AVAudioSessionModeVideoChat:AVAudioSessionModeVoiceChat;
  audioConfiguration.categoryOptions=AVAudioSessionCategoryOptionAllowBluetooth |
      (self.videoMode?AVAudioSessionCategoryOptionDefaultToSpeaker:0);
  [LKRTCAudioSessionConfiguration setWebRTCConfiguration:audioConfiguration];
  LKRTCAudioSession *callAudioSession=[LKRTCAudioSession sharedInstance];
  callAudioSession.useManualAudio=YES;
  callAudioSession.isAudioEnabled=NO;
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
          initWithAudioDeviceModuleType:LKRTCAudioDeviceModuleTypePlatformDefault
          bypassVoiceProcessing:NO
          encoderFactory:[LKRTCDefaultVideoEncoderFactory new]
          decoderFactory:[LKRTCDefaultVideoDecoderFactory new]
          audioProcessingModule:nil];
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
- (void)reconcileCamera {
  if (!self.capturer || self.cameraBusy) return;
  NSUInteger generation=self.generation;
  LKRTCCameraVideoCapturer *capturer=self.capturer;
  if (self.cameraCapturing &&
      (!self.activated || !self.cameraOn || self.capturingPosition!=self.cameraPosition)) {
    self.cameraBusy=YES;
    [capturer stopCaptureWithCompletionHandler:^{
      dispatch_async(dispatch_get_main_queue(), ^{
        if (generation!=self.generation || capturer!=self.capturer) return;
        self.cameraCapturing=NO;
        self.cameraBusy=NO;
        [self reconcileCamera];
      });
    }];
    return;
  }
  if (!self.activated || !self.cameraOn || self.cameraCapturing) return;
  NSArray<AVCaptureDevice *> *devices=[LKRTCCameraVideoCapturer captureDevices];
  AVCaptureDevice *chosen=nil;
  for (AVCaptureDevice *device in devices) {
    if (device.position==self.cameraPosition) { chosen=device; break; }
  }
  if (!chosen) { [self fail]; return; }
  AVCaptureDeviceFormat *best=nil;
  for (AVCaptureDeviceFormat *format in [LKRTCCameraVideoCapturer supportedFormatsForDevice:chosen]) {
    CMVideoDimensions dimensions=CMVideoFormatDescriptionGetDimensions(format.formatDescription);
    if (dimensions.width<=1280 && dimensions.width>=640 &&
        (!best || dimensions.width>CMVideoFormatDescriptionGetDimensions(best.formatDescription).width)) best=format;
  }
  if (!best) { [self fail]; return; }
  double maxFPS=0;
  for (AVFrameRateRange *range in best.videoSupportedFrameRateRanges) maxFPS=MAX(maxFPS,range.maxFrameRate);
  self.cameraBusy=YES;
  AVCaptureDevicePosition startingPosition=self.cameraPosition;
  [capturer startCaptureWithDevice:chosen format:best fps:(NSInteger)MIN(24,maxFPS)
      completionHandler:^(NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
          if (generation!=self.generation || capturer!=self.capturer) return;
          self.cameraBusy=NO;
          if (error) { [self fail]; return; }
          self.cameraCapturing=YES;
          self.capturingPosition=startingPosition;
          [self reconcileCamera];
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
    if (self.activated) { done(@{@"active":@YES,@"connected":@(self.connected)},nil); return; }
    if (!self.installed || self.receivers!=(self.videoMode?2:1) ||
        self.cryptors.count!=(self.videoMode?4:2)) {
      done(nil,@"incomplete-frame-protection"); return;
    }
    NSError *error=nil; LKRTCAudioSession *session=[LKRTCAudioSession sharedInstance];
    [session lockForConfiguration];
    BOOL configured=[session setConfiguration:[LKRTCAudioSessionConfiguration webRTCConfiguration] error:&error];
    if (configured && !self.systemManaged) {
      self.audioSessionActive=[session setActive:YES error:&error];
      configured=self.audioSessionActive;
    }
    if (configured && (!self.systemManaged || self.systemAudioActive)) configured=[session overrideOutputAudioPort:self.videoMode?
        AVAudioSessionPortOverrideSpeaker:AVAudioSessionPortOverrideNone error:&error];
    [session unlockForConfiguration];
    if (!configured) {
      NSLog(@"Qyveil call audio setup failed: %@ (%ld)",error.domain,(long)error.code);
      [self fail]; done(nil,@"audio-session-failed"); return;
    }
    self.activated=YES; self.audio.isEnabled=!self.muted;
    self.remoteAudio.source.volume=1.0;
    self.remoteAudio.isEnabled=YES;
    session.isAudioEnabled=!self.systemManaged || self.systemAudioActive;
    if ((!self.systemManaged || self.systemAudioActive) && ![self ensureAudioPlayout]) {
      NSLog(@"Qyveil call audio playout failed to start");
      [self fail]; done(nil,@"audio-playout-failed"); return;
    }
    self.video.isEnabled=self.cameraOn;
    if (self.videoMode && self.cameraOn) [self reconcileCamera];
    if (self.connected) QEmit(@{@"type":@"connected",@"callId":self.callID});
    done(@{@"active":@YES,@"connected":@(self.connected)},nil); return;
  }
  if ([action isEqual:@"audio-diagnostics"]) {
    LKRTCPeerConnection *pc=self.pc;
    NSUInteger generation=self.generation;
    [pc statisticsWithCompletionHandler:^(LKRTCStatisticsReport *report) {
      dispatch_async(dispatch_get_main_queue(), ^{
        if (pc!=self.pc || generation!=self.generation) { done(nil,@"retired-call"); return; }
        uint64_t sent=0, received=0, samples=0;
        double micLevel=0, remoteLevel=0;
        BOOL micLevelAvailable=NO, remoteLevelAvailable=NO;
        for (LKRTCStatistics *stat in report.statistics.allValues) {
          NSDictionary *v=stat.values;
          if (![v[@"kind"] isEqual:@"audio"] && ![v[@"mediaType"] isEqual:@"audio"]) continue;
          if ([stat.type isEqual:@"outbound-rtp"]) sent+=[v[@"packetsSent"] unsignedLongLongValue];
          if ([stat.type isEqual:@"inbound-rtp"]) {
            received+=[v[@"packetsReceived"] unsignedLongLongValue];
            samples+=[v[@"totalSamplesReceived"] unsignedLongLongValue];
            if ([v[@"audioLevel"] isKindOfClass:NSNumber.class]) {
              remoteLevelAvailable=YES;
              remoteLevel=MAX(remoteLevel,[v[@"audioLevel"] doubleValue]);
            }
          }
          if ([stat.type isEqual:@"media-source"] && [v[@"audioLevel"] isKindOfClass:NSNumber.class]) {
            micLevelAvailable=YES;
            micLevel=MAX(micLevel,[v[@"audioLevel"] doubleValue]);
          }
        }
        AVAudioSession *audio=[AVAudioSession sharedInstance];
        NSString *port=audio.currentRoute.outputs.firstObject.portType;
        NSString *route=[port isEqual:AVAudioSessionPortBuiltInSpeaker]?@"speaker":
            [port isEqual:AVAudioSessionPortBuiltInReceiver]?@"receiver":port.length?@"external":@"none";
        // Only bounded counters and local device state cross the bridge.
        // No raw stats, addresses, SDP, keys, device names or audio are exposed.
        done(@{@"sent":@(sent),@"received":@(received),@"samples":@(samples),
            @"micLevel":@(micLevel),@"remoteLevel":@(remoteLevel),
            @"micLevelAvailable":@(micLevelAvailable),@"remoteLevelAvailable":@(remoteLevelAvailable),
            @"inputAvailable":@(audio.inputAvailable),@"volume":@(audio.outputVolume),
            @"audioEnabled":@([LKRTCAudioSession sharedInstance].isAudioEnabled),
            @"playoutAvailable":@(self.factory.audioDeviceModule!=nil),
            @"playing":@(self.factory.audioDeviceModule.playing),
            @"recording":@(self.factory.audioDeviceModule.recording),
            @"route":route},nil);
      });
    }];
    return;
  }
  if ([action isEqual:@"speaker"]) {
    if (!self.activated || ![value[@"enabled"] isKindOfClass:NSNumber.class]) {
      done(nil,@"audio-output-unavailable"); return;
    }
    NSError *error=nil; LKRTCAudioSession *session=[LKRTCAudioSession sharedInstance];
    [session lockForConfiguration];
    BOOL speaker=[value[@"enabled"] boolValue];
    LKRTCAudioSessionConfiguration *configuration=[LKRTCAudioSessionConfiguration webRTCConfiguration];
    configuration.categoryOptions=AVAudioSessionCategoryOptionAllowBluetooth |
        (speaker?AVAudioSessionCategoryOptionDefaultToSpeaker:0);
    [LKRTCAudioSessionConfiguration setWebRTCConfiguration:configuration];
    BOOL routed=[session setConfiguration:configuration error:&error];
    if (routed) routed=[session overrideOutputAudioPort:speaker?
        AVAudioSessionPortOverrideSpeaker:AVAudioSessionPortOverrideNone error:&error];
    [session unlockForConfiguration];
    if (!routed) {
      NSLog(@"Qyveil call audio route failed: %@ (%ld)",error.domain,(long)error.code);
      done(nil,@"audio-output-failed"); return;
    }
    if (![self ensureAudioPlayout]) {
      [self fail]; done(nil,@"audio-playout-failed"); return;
    }
  } else if ([action isEqual:@"mute"]) {
    self.muted=[value[@"muted"] boolValue]; self.audio.isEnabled=self.activated&&!self.muted;
  } else if ([action isEqual:@"camera"]) {
    self.cameraOn=[value[@"enabled"] boolValue]; self.video.isEnabled=self.activated&&self.cameraOn;
    [self reconcileCamera];
  } else if ([action isEqual:@"switch"]) {
    if (self.cameraOn && self.videoMode) {
      self.cameraPosition=self.cameraPosition==AVCaptureDevicePositionFront?
          AVCaptureDevicePositionBack:AVCaptureDevicePositionFront;
      [self reconcileCamera];
    }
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
    if ([kind isEqual:@"audio"]) {
      self.remoteAudio=(LKRTCAudioTrack *)receiver.track;
      self.remoteAudio.isEnabled=self.activated;
      self.remoteAudio.source.volume=1.0;
    }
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

void QyveilLiveCallSystemAudio(NSString *callID, BOOL active) {
#if QYVEIL_CALL_SDK_CANDIDATE && QYVEIL_EXPERIMENTAL_LIVE_CALLS
  dispatch_async(dispatch_get_main_queue(), ^{
    LKRTCAudioSession *session=[LKRTCAudioSession sharedInstance];
    // Notify the same platform ADM used by the existing protected media bridge.
    // CallKit, not this bridge, owns AVAudioSession activation for these calls.
    if (active) [session audioSessionDidActivate:AVAudioSession.sharedInstance];
    else [session audioSessionDidDeactivate:AVAudioSession.sharedInstance];
    QyveilLiveCall *owner=QOwner();
    if (!owner.systemManaged || ![owner.callID isEqual:callID]) return;
    owner.systemAudioActive=active;
    session.isAudioEnabled=active && owner.activated && owner.installed;
    if (active && owner.activated && owner.installed) {
      [session lockForConfiguration];
      NSError *error=nil;
      BOOL routed=[session overrideOutputAudioPort:owner.videoMode?
          AVAudioSessionPortOverrideSpeaker:AVAudioSessionPortOverrideNone error:&error];
      [session unlockForConfiguration];
      if (!routed || ![owner ensureAudioPlayout]) [owner fail];
    }
  });
#endif
}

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
  // Fill the small self-preview without stretching; retain the full remote frame.
  if (!remote) {
    view.renderer.videoContentMode=UIViewContentModeScaleAspectFill;
    view.clipsToBounds=YES;
  }
  view.remote=remote; [QOwner() render]; return view;
#else
  return [UIView new];
#endif
}
