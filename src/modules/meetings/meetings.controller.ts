import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  type RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser, Serialize } from '../../common/index.js';
import { CreateMeetingDto } from './dto/create-meeting.dto.js';
import { JoinMeetingResponseDto } from './dto/join-meeting-response.dto.js';
import { MeetingResponseDto } from './dto/meeting-response.dto.js';
import { MeetingWebhookResponseDto } from './dto/meeting-webhook-response.dto.js';
import { MeetingsService } from './meetings.service.js';

@ApiTags('Meetings')
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetingsService: MeetingsService) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MeetingResponseDto)
  @ApiOperation({
    summary: 'Create a 1-on-1 meeting (temporary until Scheduling lands)',
  })
  @ApiResponse({
    status: 201,
    description: 'Meeting created successfully',
    type: MeetingResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid participant or schedule timestamps',
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 404, description: 'Participant user not found' })
  async createMeeting(
    @CurrentUser() userId: string,
    @Body() dto: CreateMeetingDto,
  ): Promise<MeetingResponseDto> {
    return this.meetingsService.createMeeting({
      participant1Id: userId,
      participant2Id: dto.participantId,
      scheduledStartAt: dto.scheduledStartAt
        ? new Date(dto.scheduledStartAt)
        : null,
      scheduledEndAt: dto.scheduledEndAt ? new Date(dto.scheduledEndAt) : null,
    });
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MeetingResponseDto)
  @ApiOperation({
    summary: 'List all meetings for the authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Meetings retrieved successfully',
    type: [MeetingResponseDto],
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  async listMeetings(
    @CurrentUser() userId: string,
  ): Promise<MeetingResponseDto[]> {
    return this.meetingsService.listMeetingsForUser(userId);
  }

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @Serialize(MeetingWebhookResponseDto)
  @ApiOperation({ summary: 'Handle signed LiveKit webhook events' })
  @ApiResponse({
    status: 200,
    description: 'Webhook acknowledged',
    type: MeetingWebhookResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid webhook signature',
  })
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
  ): Promise<MeetingWebhookResponseDto> {
    const rawBody = req.rawBody?.toString('utf8');
    const authHeader =
      typeof req.headers.authorization === 'string'
        ? req.headers.authorization
        : typeof req.headers.authorize === 'string'
          ? req.headers.authorize
          : undefined;
    return this.meetingsService.handleWebhook(rawBody, authHeader);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MeetingResponseDto)
  @ApiOperation({
    summary: 'Get meeting details for an authorized participant',
  })
  @ApiParam({ name: 'id', description: 'Meeting UUID' })
  @ApiResponse({
    status: 200,
    description: 'Meeting details retrieved successfully',
    type: MeetingResponseDto,
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({
    status: 403,
    description: 'User is not a participant of this meeting',
  })
  @ApiResponse({ status: 404, description: 'Meeting not found' })
  async getMeeting(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<MeetingResponseDto> {
    return this.meetingsService.getMeetingForUser(id, userId);
  }

  @Post(':id/join')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Serialize(JoinMeetingResponseDto)
  @ApiOperation({
    summary: 'Join a meeting and receive a scoped LiveKit access token',
  })
  @ApiParam({ name: 'id', description: 'Meeting UUID' })
  @ApiResponse({
    status: 200,
    description: 'Join token issued successfully',
    type: JoinMeetingResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Meeting cancelled or outside allowed join window',
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({
    status: 403,
    description: 'User is not a participant of this meeting',
  })
  @ApiResponse({ status: 404, description: 'Meeting not found' })
  async joinMeeting(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<JoinMeetingResponseDto> {
    return this.meetingsService.joinMeeting(id, userId);
  }
}
