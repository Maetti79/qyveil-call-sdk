#ifndef QYVEIL_AUDIO_H
#define QYVEIL_AUDIO_H
#include <stdint.h>
int qaudio_profile_capacity(int profile);
int qaudio_profile_samples(int profile);
int qaudio_profile_low(int profile);
int qaudio_profile_high(int profile);
int qaudio_profile_encode(int profile, const uint8_t *bytes, int count, float *pcm, int capacity);
int qaudio_profile_decode(int profile, const float *pcm, int samples, uint8_t *bytes, int capacity);
int qaudio_capacity(void);
int qaudio_samples(void);
int qaudio_encode(const uint8_t *bytes, int count, float *pcm, int capacity);
int qaudio_decode(const float *pcm, int samples, uint8_t *bytes, int capacity);
#endif
