import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser, Serialize } from '../../common/index.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { MentorsService } from './mentors.service.js';
import { MentorFavoritesService } from './mentor-favorites.service.js';
import { MentorMatchingService } from './mentor-matching.service.js';
import { CreateMentorDto } from './dto/create-mentor.dto.js';
import { UpdateMentorDto } from './dto/update-mentor.dto.js';
import { UpdateMentorStatusDto } from './dto/update-mentor-status.dto.js';
import { MentorQueryDto } from './dto/mentor-query.dto.js';
import {
  MentorResponseDto,
  PaginatedMentorResponseDto,
} from './dto/mentor-response.dto.js';
import {
  FavoriteMentorIdsResponseDto,
  FavoriteMentorStatusDto,
} from './dto/favorite-mentor-response.dto.js';
import { MentorRecommendationResponseDto } from './dto/mentor-recommendation-response.dto.js';
import { RecommendationQueryDto } from './dto/recommendation-query.dto.js';

@ApiTags('Mentors')
@Controller('mentors')
export class MentorsController {
  constructor(
    private readonly mentors: MentorsService,
    private readonly favorites: MentorFavoritesService,
    private readonly matching: MentorMatchingService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MentorResponseDto)
  @ApiOperation({ summary: 'Create your mentor profile' })
  @ApiResponse({ status: 201, type: MentorResponseDto })
  @ApiResponse({ status: 409, description: 'Mentor profile already exists' })
  @ApiResponse({ status: 400, description: 'Invalid profile data' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 404, description: 'User no longer exists' })
  create(
    @CurrentUser() userId: string,
    @Body() dto: CreateMentorDto,
  ): Promise<MentorResponseDto> {
    return this.mentors.create(userId, dto);
  }

  @Patch('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MentorResponseDto)
  @ApiOperation({ summary: 'Update your mentor profile' })
  @ApiResponse({ status: 200, type: MentorResponseDto })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  @ApiResponse({ status: 400, description: 'Invalid profile data' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  update(
    @CurrentUser() userId: string,
    @Body() dto: UpdateMentorDto,
  ): Promise<MentorResponseDto> {
    return this.mentors.update(userId, dto);
  }

  @Patch('me/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MentorResponseDto)
  @ApiOperation({ summary: 'Activate or deactivate your own mentor profile' })
  @ApiResponse({ status: 200, type: MentorResponseDto })
  @ApiResponse({ status: 404, description: 'Mentor profile not found' })
  @ApiResponse({ status: 400, description: 'isActive must be a boolean' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  setStatus(
    @CurrentUser() userId: string,
    @Body() dto: UpdateMentorStatusDto,
  ): Promise<MentorResponseDto> {
    return this.mentors.setStatus(userId, dto.isActive);
  }

  // Declared before GET :id, otherwise "recommendations" would be parsed as an ID.
  @Get('recommendations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(MentorRecommendationResponseDto)
  @ApiOperation({
    summary: 'Mentors recommended for you, ranked by match score',
  })
  @ApiResponse({ status: 200, type: MentorRecommendationResponseDto })
  @ApiResponse({ status: 400, description: 'Invalid limit' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 404, description: 'User no longer exists' })
  recommendations(
    @CurrentUser() userId: string,
    @Query() query: RecommendationQueryDto,
  ): Promise<MentorRecommendationResponseDto> {
    return this.matching.recommend(userId, query.limit);
  }

  // Declared before GET :id, otherwise "favorites" would be parsed as an ID.
  @Get('favorites/ids')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(FavoriteMentorIdsResponseDto)
  @ApiOperation({ summary: 'Get IDs of your favorited active mentors' })
  @ApiResponse({ status: 200, type: FavoriteMentorIdsResponseDto })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  favoriteIds(
    @CurrentUser() userId: string,
  ): Promise<FavoriteMentorIdsResponseDto> {
    return this.favorites.findFavoriteIds(userId);
  }

  @Get('favorites')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(PaginatedMentorResponseDto)
  @ApiOperation({
    summary: 'List your favorited active mentors with filters and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedMentorResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid search or pagination parameters',
  })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  listFavorites(
    @CurrentUser() userId: string,
    @Query() query: MentorQueryDto,
  ): Promise<PaginatedMentorResponseDto> {
    return this.favorites.findAll(userId, query);
  }

  @Post(':id/favorite')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(FavoriteMentorStatusDto)
  @ApiOperation({ summary: 'Add an active mentor to your favorites' })
  @ApiResponse({ status: 200, type: FavoriteMentorStatusDto })
  @ApiResponse({ status: 400, description: 'Invalid UUID or self-favorite' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  @ApiResponse({ status: 404, description: 'Mentor not found or inactive' })
  addFavorite(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<FavoriteMentorStatusDto> {
    return this.favorites.add(userId, id);
  }

  @Delete(':id/favorite')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @Serialize(FavoriteMentorStatusDto)
  @ApiOperation({ summary: 'Remove a mentor from your favorites' })
  @ApiResponse({ status: 200, type: FavoriteMentorStatusDto })
  @ApiResponse({ status: 400, description: 'Invalid UUID' })
  @ApiResponse({ status: 401, description: 'Authentication required' })
  removeFavorite(
    @CurrentUser() userId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<FavoriteMentorStatusDto> {
    return this.favorites.remove(userId, id);
  }

  @Get()
  @Serialize(PaginatedMentorResponseDto)
  @ApiOperation({
    summary: 'Discover active mentors with filters and pagination',
  })
  @ApiResponse({ status: 200, type: PaginatedMentorResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Invalid search or pagination parameters',
  })
  findAll(@Query() query: MentorQueryDto): Promise<PaginatedMentorResponseDto> {
    return this.mentors.findAll(query);
  }

  @Get(':id')
  @Serialize(MentorResponseDto)
  @ApiOperation({ summary: 'Get an active mentor by mentor profile ID' })
  @ApiResponse({ status: 200, type: MentorResponseDto })
  @ApiResponse({ status: 404, description: 'Mentor not found or inactive' })
  @ApiResponse({ status: 400, description: 'Invalid UUID' })
  findOne(
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<MentorResponseDto> {
    return this.mentors.findOne(id);
  }
}
