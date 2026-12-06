import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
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
import { AvailabilityResponseDto } from './dto/availability-response.dto.js';
import { SlotsQueryDto } from './dto/slots-query.dto.js';
import { SlotsResponseDto } from './dto/slots-response.dto.js';
import { UpdateAvailabilityDto } from './dto/update-availability.dto.js';
import { MentorAvailabilityService } from './mentor-availability.service.js';

@ApiTags('Mentor Availability')
@Controller('mentors')
export class MentorAvailabilityController {
  constructor(private readonly availability: MentorAvailabilityService) {}

  @Get('me/availability')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(AvailabilityResponseDto)
  @ApiOperation({ summary: "Get the current mentor's weekly availability" })
  @ApiResponse({ status: 200, type: AvailabilityResponseDto })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  getOwn(@CurrentUser() userId: string): Promise<AvailabilityResponseDto> {
    return this.availability.getOwn(userId);
  }

  @Put('me/availability')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(AvailabilityResponseDto)
  @ApiOperation({
    summary: "Replace the current mentor's timezone and weekly availability",
  })
  @ApiResponse({ status: 200, type: AvailabilityResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid timezone, times, or overlapping windows',
  })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  replaceOwn(
    @CurrentUser() userId: string,
    @Body() dto: UpdateAvailabilityDto,
  ): Promise<AvailabilityResponseDto> {
    return this.availability.replaceOwn(userId, dto);
  }

  @Get(':id/slots')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(SlotsResponseDto)
  @ApiOperation({ summary: "List a mentor's bookable session slots" })
  @ApiParam({ name: 'id', description: 'Mentor profile UUID' })
  @ApiResponse({ status: 200, type: SlotsResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid duration or range' })
  @ApiResponse({ status: 401, description: 'User not authenticated' })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  getSlots(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: SlotsQueryDto,
  ): Promise<SlotsResponseDto> {
    return this.availability.getSlots(id, query);
  }
}
