#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void QyveilLiveCallSetHandler(void (^ _Nullable handler)(NSDictionary *event));
FOUNDATION_EXPORT void QyveilLiveCallCommand(NSDictionary *command,
    void (^completion)(NSDictionary * _Nullable result, NSString * _Nullable error));
FOUNDATION_EXPORT UIView *QyveilLiveCallVideoView(BOOL remote);
NS_ASSUME_NONNULL_END
