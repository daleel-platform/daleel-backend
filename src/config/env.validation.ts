import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  ValidateIf,
  IsNotEmpty,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export enum Environment {
  Development = 'development',
  Production = 'production',
  Test = 'test',
}

function hasAnyLiveKitEnv(env: EnvironmentVariables): boolean {
  return [env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET].some(
    (value) => value !== undefined,
  );
}

export class EnvironmentVariables {
  @ValidateIf((env: EnvironmentVariables) =>
    [
      env.CLOUDINARY_CLOUD_NAME,
      env.CLOUDINARY_API_KEY,
      env.CLOUDINARY_API_SECRET,
    ].some((value) => value !== undefined),
  )
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_CLOUD_NAME: string;

  @ValidateIf((env: EnvironmentVariables) =>
    [
      env.CLOUDINARY_CLOUD_NAME,
      env.CLOUDINARY_API_KEY,
      env.CLOUDINARY_API_SECRET,
    ].some((value) => value !== undefined),
  )
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_KEY: string;

  @ValidateIf((env: EnvironmentVariables) =>
    [
      env.CLOUDINARY_CLOUD_NAME,
      env.CLOUDINARY_API_KEY,
      env.CLOUDINARY_API_SECRET,
    ].some((value) => value !== undefined),
  )
  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_SECRET: string;

  @IsInt()
  @Min(1)
  @Max(52428800)
  STORAGE_IMAGE_MAX_BYTES: number = 5242880;

  @IsInt()
  @Min(1)
  @Max(52428800)
  STORAGE_DOCUMENT_MAX_BYTES: number = 15728640;

  @IsEnum(Environment)
  @IsOptional()
  NODE_ENV: Environment = Environment.Development;

  @IsNumber()
  @IsOptional()
  PORT: number = 3000;

  @IsString()
  DATABASE_URL: string;

  @IsString()
  @MinLength(32)
  JWT_SECRET: string;

  @IsString()
  @MinLength(32)
  JWT_REFRESH_SECRET: string;

  @IsInt()
  @Min(1)
  JWT_ACCESS_EXPIRES_IN: number = 900;

  @IsInt()
  @Min(1)
  JWT_REFRESH_EXPIRES_IN: number = 604800;

  @IsNotEmpty()
  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['http', 'https'],
  })
  PASSWORD_RESET_URL: string;

  @IsInt()
  @Min(1)
  PASSWORD_RESET_EXPIRES_IN: number = 1200;

  // SMTP Configuration

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SMTP_HOST?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SMTP_USER?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SMTP_PASSWORD?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  SMTP_FROM?: string;

  @IsInt()
  @Min(4)
  @Max(31)
  BCRYPT_SALT_ROUNDS: number = 12;

  @IsString()
  @IsOptional()
  CORS_ORIGIN?: string;

  // Local AI embeddings for mentor matching. Defaults to on, except in tests
  // (see validate()), so test runs never download the model.
  @Transform(({ obj }: { obj: Record<string, unknown> }) => {
    const value = obj.EMBEDDINGS_ENABLED;
    return value === 'true' ? true : value === 'false' ? false : value;
  })
  @IsOptional()
  @IsBoolean()
  EMBEDDINGS_ENABLED?: boolean;

  @IsInt()
  @Min(60)
  @Max(86400)
  RECOMMENDATIONS_CACHE_TTL: number = 3600;

  @ValidateIf(hasAnyLiveKitEnv)
  @IsNotEmpty()
  @IsUrl({
    require_tld: false,
    require_protocol: true,
    protocols: ['ws', 'wss', 'http', 'https'],
  })
  LIVEKIT_URL?: string;

  @ValidateIf(hasAnyLiveKitEnv)
  @IsString()
  @IsNotEmpty()
  LIVEKIT_API_KEY?: string;

  @ValidateIf(hasAnyLiveKitEnv)
  @IsString()
  @IsNotEmpty()
  LIVEKIT_API_SECRET?: string;
}

export function validate(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validatedConfig = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
    validationError: { target: false, value: false },
  });

  if (errors.length > 0) {
    throw new Error(`Environment validation error: ${errors.toString()}`);
  }
  const smtpValues = [
    validatedConfig.SMTP_HOST,
    validatedConfig.SMTP_PORT,
    validatedConfig.SMTP_USER,
    validatedConfig.SMTP_PASSWORD,
    validatedConfig.SMTP_FROM,
  ];

  const smtpConfigured = smtpValues.every(
    (value) => value !== undefined && value !== null && value !== '',
  );

  const smtpPartiallyConfigured = smtpValues.some(
    (value) => value !== undefined && value !== null && value !== '',
  );

  if (smtpPartiallyConfigured && !smtpConfigured) {
    throw new Error('Incomplete SMTP configuration');
  }

  if (validatedConfig.NODE_ENV === Environment.Production && !smtpConfigured) {
    throw new Error('SMTP configuration is required in production');
  }

  const livekitValues = [
    validatedConfig.LIVEKIT_URL,
    validatedConfig.LIVEKIT_API_KEY,
    validatedConfig.LIVEKIT_API_SECRET,
  ];
  const livekitConfigured = livekitValues.every(
    (value) => value !== undefined && value !== null && value !== '',
  );

  if (
    validatedConfig.NODE_ENV === Environment.Production &&
    !livekitConfigured
  ) {
    throw new Error('LiveKit configuration is required in production');
  }

  validatedConfig.EMBEDDINGS_ENABLED ??=
    validatedConfig.NODE_ENV !== Environment.Test;
  return validatedConfig;
}
