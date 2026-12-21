export type CloudinaryFolder =
  | 'products'
  | 'categories'
  | 'collections'
  | 'banners'
  | 'profiles'
  | 'reviews';

export interface UploadedMediaFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

export interface CloudinaryUploadResult {
  url: string;
  publicId: string;
  assetId: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
  folder: string;
  storage: 'cloudinary' | 'local';
}

export interface CloudinaryImageMetadata {
  publicId: string;
  assetId?: string;
  url: string;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
  createdAt?: string;
}
