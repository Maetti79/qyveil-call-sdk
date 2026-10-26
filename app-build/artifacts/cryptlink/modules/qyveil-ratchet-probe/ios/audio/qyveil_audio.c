/* Qyveil framing adapter; upstream Cyrinx files are unmodified.
 * Bounded interoperable audible presets, not an acoustic speed claim. */
#include "qyveil_audio.h"
#include "cyrinx/cyrinx_bulk.h"
#include <math.h>
#define PROFILE(HI,SYMS) { \
  .f_lo=600, .f_hi=HI, .pilot_every=8, .bits_per_bin=2, .rate="1/2", \
  .n_sym=SYMS, .nfft=2048, .cp=768, .sr=48000, .amp=0.15, .clip_sigma=3.5, \
  .chirp_f0=600, .chirp_f1=HI }
/* Stable IDs shared with the UI. No mutable global codec configuration: a
 * stopped profile's pending DSP job cannot change a new session's geometry. */
/* The narrow band needs a longer frame to fit the codec's protected block.
 * Keeping 16 symbols there produces invalid geometry, not a slower valid mode. */
static const cyrinx_bulk_config profiles[] = { PROFILE(10000,16), PROFILE(6000,16), PROFILE(4000,32) };
static const cyrinx_bulk_config *get_profile(int id) {
  return id >= 0 && id < 3 ? &profiles[id] : 0;
}
int qaudio_profile_capacity(int id) {
  const cyrinx_bulk_config *p=get_profile(id);
  cyrinx_bulk_geometry g;
  return p && cyrinx_bulk_compute_geometry(p,&g)==0 ? g.payload_bytes : -1;
}
int qaudio_profile_samples(int id) {
  const cyrinx_bulk_config *p=get_profile(id);
  cyrinx_bulk_geometry g;
  return p && cyrinx_bulk_compute_geometry(p,&g)==0 ? g.frame_samples : -1;
}
int qaudio_profile_low(int id) { const cyrinx_bulk_config *p=get_profile(id); return p ? (int)p->f_lo : -1; }
int qaudio_profile_high(int id) { const cyrinx_bulk_config *p=get_profile(id); return p ? (int)p->f_hi : -1; }
int qaudio_profile_encode(int id,const uint8_t *bytes,int count,float *pcm,int capacity) {
  const cyrinx_bulk_config *p=get_profile(id);
  if(!p || !bytes || !pcm || count!=qaudio_profile_capacity(id) || capacity<qaudio_profile_samples(id))return -1;
  return (int)cyrinx_bulk_modulate(p,bytes,count,pcm,capacity,0);
}
int qaudio_profile_decode(int id,const float *pcm,int samples,uint8_t *bytes,int capacity) {
  const cyrinx_bulk_config *p=get_profile(id);
  const int frame=qaudio_profile_samples(id);
  if(!p || !pcm || !bytes || samples<frame || samples>frame*3 || capacity<qaudio_profile_capacity(id))return -1;
  for(int i=0;i<samples;i++)if(!isfinite(pcm[i]))return -1;
  int ok=0,total=0;
  int n=(int)cyrinx_bulk_demodulate(p,pcm,samples,bytes,capacity,&ok,&total,0);
  return n>0 && total>0 && ok==total ? n : -1;
}
/* Keep the original full-band ABI available for existing callers. */
int qaudio_capacity(void) { return qaudio_profile_capacity(0); }
int qaudio_samples(void) { return qaudio_profile_samples(0); }
int qaudio_encode(const uint8_t *b,int n,float *p,int c) { return qaudio_profile_encode(0,b,n,p,c); }
int qaudio_decode(const float *p,int n,uint8_t *b,int c) { return qaudio_profile_decode(0,p,n,b,c); }
