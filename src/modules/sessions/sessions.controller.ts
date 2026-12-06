import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser, Serialize } from '../../common/index.js';
import { CreateSessionDto } from './dto/create-session.dto.js';
import { SessionQueryDto } from './dto/session-query.dto.js';
import { SessionResponseDto } from './dto/session-response.dto.js';
import { SessionsService } from './sessions.service.js';

@ApiTags('Sessions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Serialize(SessionResponseDto)
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post()
  @ApiOperation({ summary: 'Request a session in one of a mentor’s slots' })
  @ApiResponse({ status: 201, type: SessionResponseDto })
  @ApiResponse({
    status: 400,
    description:
      'Outside availability, too soon, too far ahead, or self-booking',
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  @ApiResponse({ status: 409, description: 'Slot no longer available' })
  request(
    @CurrentUser() userId: string,
    @Body() dto: CreateSessionDto,
  ): Promise<SessionResponseDto> {
    return this.sessions.request(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: "List the current user's sessions, earliest first" })
  @ApiResponse({ status: 200, type: [SessionResponseDto] })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  list(
    @CurrentUser() userId: string,
    @Query() query: SessionQueryDto,
  ): Promise<SessionResponseDto[]> {
    return this.sessions.list(userId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the current user’s sessions' })
  @ApiParam({ name: 'id', description: 'Session UUID' })
  @ApiResponse({ status: 200, type: SessionResponseDto })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 403, description: 'Not a participant' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  getOne(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SessionResponseDto> {
    return this.sessions.getOne(userId, id);
  }

  @Patch(':id/confirm')
  @ApiOperation({ summary: 'Mentor accepts a pending request' })
  @ApiParam({ name: 'id', description: 'Session UUID' })
  @ApiResponse({ status: 200, type: SessionResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not pending' })
  @ApiResponse({ status: 403, description: 'Not the mentor' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 409, description: 'Changed concurrently' })
  confirm(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SessionResponseDto> {
    return this.sessions.confirm(userId, id);
  }

  @Patch(':id/decline')
  @ApiOperation({ summary: 'Mentor declines a pending request' })
  @ApiParam({ name: 'id', description: 'Session UUID' })
  @ApiResponse({ status: 200, type: SessionResponseDto })
  @ApiResponse({ status: 400, description: 'Session is not pending' })
  @ApiResponse({ status: 403, description: 'Not the mentor' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 409, description: 'Changed concurrently' })
  decline(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SessionResponseDto> {
    return this.sessions.decline(userId, id);
  }

  @Patch(':id/cancel')
  @ApiOperation({
    summary: 'Either participant cancels, up to 2 hours before the start',
  })
  @ApiParam({ name: 'id', description: 'Session UUID' })
  @ApiResponse({ status: 200, type: SessionResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Not pending or confirmed, or within 2 hours of the start',
  })
  @ApiResponse({ status: 403, description: 'Not a participant' })
  @ApiResponse({ status: 404, description: 'Session not found' })
  @ApiResponse({ status: 409, description: 'Changed concurrently' })
  cancel(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SessionResponseDto> {
    return this.sessions.cancel(userId, id);
  }
}
