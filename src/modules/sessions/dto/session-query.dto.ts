import { ApiPropertyOptional } from '@nestjs/swagger';
import { SessionStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional } from 'class-validator';

export const SESSION_ROLES = ['mentor', 'mentee'] as const;
export type SessionRole = (typeof SESSION_ROLES)[number];

export class SessionQueryDto {
  @ApiPropertyOptional({
    enum: SESSION_ROLES,
    description:
      'Only sessions where the user has this role. Defaults to both.',
  })
  @IsOptional()
  @IsIn(SESSION_ROLES)
  role?: SessionRole;

  @ApiPropertyOptional({ enum: SessionStatus })
  @IsOptional()
  @IsEnum(SessionStatus)
  status?: SessionStatus;
}
