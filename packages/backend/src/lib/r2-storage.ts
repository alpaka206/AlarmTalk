/** 저장할 목소리 원본. 키는 `userId`(JWT 인증 주체)와 시각으로 만든다 — 사용자 입력에서 파생된 세그먼트가 없다. */
type StoreInput = {
  userId: string;
  bytes: Uint8Array<ArrayBufferLike>;
  mimeType: string;
  durationMs?: number;
  originalName?: string;
};

type StoredObject = {
  objectKey: string;
  userId: string;
  mimeType: string;
  sizeBytes: number;
  durationMs?: number;
  originalName?: string;
  createdAt: string;
};

/**
 * 클론 원본 최대 크기(25 MiB ≈ 2분 음성). voice-profile(/clone) 이 arrayBuffer→R2→ElevenLabs
 * 전에 크기 가드로 쓴다.
 */
export const MAX_VOICE_UPLOAD_BYTES = 25 * 1024 * 1024;

/** 목소리 업로드 원본의 키 앞머리(`voices/<userId>/`) — `store` 가 만드는 키의 **단일 출처**. */
export function voiceUploadKeyPrefix(userId: string): string {
  return `voices/${userId}/`;
}

/** 목소리 원본·합성 음원을 R2 에 두는 얇은 래퍼. 메타데이터는 R2 customMetadata 에 싣는다. */
export class R2VoiceStorage {
  private bucket: R2Bucket;
  private counter = 0;

  constructor(bucket: R2Bucket) {
    this.bucket = bucket;
  }

  async store(input: StoreInput): Promise<StoredObject> {
    this.counter += 1;
    const objectKey = `${voiceUploadKeyPrefix(input.userId)}${Date.now()}_${this.counter}`;
    return this.storeAtKey(objectKey, input);
  }

  async storeAtKey(objectKey: string, input: StoreInput): Promise<StoredObject> {
    const meta: StoredObject = {
      objectKey,
      userId: input.userId,
      mimeType: input.mimeType,
      sizeBytes: input.bytes.byteLength,
      durationMs: input.durationMs,
      originalName: input.originalName,
      createdAt: new Date().toISOString(),
    };

    await this.bucket.put(objectKey, input.bytes, {
      httpMetadata: { contentType: input.mimeType },
      customMetadata: {
        userId: input.userId,
        mimeType: input.mimeType,
        sizeBytes: String(meta.sizeBytes),
        ...(input.durationMs != null ? { durationMs: String(input.durationMs) } : {}),
        ...(input.originalName != null ? { originalName: input.originalName } : {}),
        createdAt: meta.createdAt,
      },
    });

    return meta;
  }

  async get(objectKey: string): Promise<{ meta: StoredObject; bytes: Uint8Array } | null> {
    const obj = await this.bucket.get(objectKey);
    if (!obj) return null;

    const cm = obj.customMetadata ?? {};
    const meta: StoredObject = {
      objectKey,
      userId: cm.userId ?? '',
      mimeType: cm.mimeType ?? obj.httpMetadata?.contentType ?? 'application/octet-stream',
      sizeBytes: Number(cm.sizeBytes ?? obj.size),
      durationMs: cm.durationMs ? Number(cm.durationMs) : undefined,
      originalName: cm.originalName,
      createdAt: cm.createdAt ?? obj.uploaded.toISOString(),
    };

    const arrayBuf = await obj.arrayBuffer();
    return { meta, bytes: new Uint8Array(arrayBuf) };
  }

  async delete(objectKey: string): Promise<boolean> {
    await this.bucket.delete(objectKey);
    return true;
  }
}
