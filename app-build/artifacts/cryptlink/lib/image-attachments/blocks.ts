/** Bounded binary framing for a single ciphertext transfer, never image keys. */
import { MAX_IMAGE_BYTES } from './crypto';

export const IMAGE_BLOCK_BYTES = 16 * 1024;
const HEADER = 12;
const MAGIC = [0x51, 0x56, 0x49, 0x31]; // QVI1
const MAX_CIPHER = MAX_IMAGE_BYTES + 16;

export function imageBlock(ciphertext: Uint8Array, index: number): Uint8Array {
  if (ciphertext.length < 16 || ciphertext.length > MAX_CIPHER || !Number.isInteger(index) ||
      index < 0 || index >= Math.ceil(ciphertext.length / IMAGE_BLOCK_BYTES)) throw new Error('Invalid image block');
  const offset = index * IMAGE_BLOCK_BYTES;
  const bytes = ciphertext.subarray(offset, offset + IMAGE_BLOCK_BYTES);
  const frame = new Uint8Array(HEADER + bytes.length);
  frame.set(MAGIC);
  const view = new DataView(frame.buffer);
  view.setUint32(4, ciphertext.length);
  view.setUint32(8, index);
  frame.set(bytes, HEADER);
  return frame;
}

/**
 * The transfer owner must bind this assembler to one authenticated peer and
 * manifest/digest, and enforce per-peer/global quotas and a deadline.
 * finish() returns CIPHERTEXT; authentication is still required before display.
 */
export class ImageBlockAssembler {
  private readonly blocks = new Map<number, Uint8Array>();
  private discarded = false;
  constructor(readonly size: number) {
    if (!Number.isInteger(size) || size < 16 || size > MAX_CIPHER) throw new Error('Invalid image size');
  }
  accept(frame: Uint8Array): void {
    if (this.discarded || frame.length < HEADER + 1 || frame.length > HEADER + IMAGE_BLOCK_BYTES ||
        MAGIC.some((b, i) => frame[i] !== b)) throw new Error('Invalid image frame');
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const size = view.getUint32(4), index = view.getUint32(8);
    const count = Math.ceil(this.size / IMAGE_BLOCK_BYTES);
    if (size !== this.size || index >= count ||
        frame.length - HEADER !== Math.min(IMAGE_BLOCK_BYTES, this.size - index * IMAGE_BLOCK_BYTES)) {
      throw new Error('Image block bounds rejected');
    }
    const bytes = frame.subarray(HEADER);
    const previous = this.blocks.get(index);
    if (previous) {
      if (previous.some((b, i) => bytes[i] !== b)) throw new Error('Conflicting image block');
      return;
    }
    this.blocks.set(index, bytes.slice());
  }
  missing(): number[] {
    if (this.discarded) throw new Error('Image transfer closed');
    return Array.from({ length: Math.ceil(this.size / IMAGE_BLOCK_BYTES) }, (_, i) => i)
      .filter(i => !this.blocks.has(i));
  }
  finish(): Uint8Array {
    if (this.missing().length) throw new Error('Image transfer incomplete');
    const result = new Uint8Array(this.size);
    for (const [index, bytes] of this.blocks) result.set(bytes, index * IMAGE_BLOCK_BYTES);
    this.clear();
    return result;
  }
  clear() {
    for (const bytes of this.blocks.values()) bytes.fill(0);
    this.blocks.clear(); this.discarded = true;
  }
}
