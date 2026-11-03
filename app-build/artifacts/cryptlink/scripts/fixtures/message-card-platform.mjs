// Only host view/gesture APIs. TappableMessageCard and reader hooks stay real.
export const messageCardPlatform = `
  export const View='View',Pressable='Pressable',ActivityIndicator='ActivityIndicator',
    ScrollView='ScrollView',Image='Image',Text='Text',Switch='Switch',RefreshControl='RefreshControl';
  export const Alert={alert:()=>{}},Linking={openURL:async()=>{}};
  export const AccessibilityInfo={isReduceMotionEnabled:async()=>true,
    addEventListener:()=>({remove(){}})};
  class Value { constructor(value){this.value=value} setValue(value){this.value=value} stopAnimation(){} }
  export const Animated={Value,View:'AnimatedView',spring:(value,options)=>({start(){value.setValue(options.toValue)}})};
  export const PanResponder={create:handlers=>({panHandlers:handlers})};
`;
