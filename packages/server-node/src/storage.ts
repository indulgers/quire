import { createReadStream } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { BlobStorage } from '@quire/shared/server'

export class LocalBlobStorage implements BlobStorage {
  constructor(private readonly dir: string) {}
  async put(key: string, bytes: Uint8Array) {
    await mkdir(this.dir, { recursive: true })
    await writeFile(join(this.dir, key), bytes, { flag: 'wx', mode: 0o600 })
  }
  async get(key: string) { return Readable.toWeb(createReadStream(join(this.dir, key))) as ReadableStream<Uint8Array> }
  async remove(key: string) { await rm(join(this.dir, key), { force: true }) }
}
export class S3BlobStorage implements BlobStorage {
  private client: S3Client
  private bucket: string
  constructor(env: NodeJS.ProcessEnv) {
    if (!env.QUIRE_S3_BUCKET) throw new Error('QUIRE_S3_BUCKET is required')
    this.bucket = env.QUIRE_S3_BUCKET
    const accessKeyId = env.QUIRE_S3_ACCESS_KEY_ID
    const secretAccessKey = env.QUIRE_S3_SECRET_ACCESS_KEY
    if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) throw new Error('Incomplete S3 credentials')
    this.client = new S3Client({ region: env.QUIRE_S3_REGION || 'us-east-1',
      endpoint: env.QUIRE_S3_ENDPOINT || undefined, forcePathStyle: env.QUIRE_S3_FORCE_PATH_STYLE === 'true',
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined })
  }
  async put(Key: string, Body: Uint8Array) { await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key, Body })) }
  async get(Key: string) {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key }))
    if (!result.Body) throw new Error('Empty S3 response')
    return result.Body.transformToWebStream()
  }
  async remove(Key: string) { await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key })) }
}
