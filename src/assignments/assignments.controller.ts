
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import type { AuthenticatedRequest } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { MemberRole } from '../members/schemas/member.schema';
import { ParseObjectIdPipe } from '../common/parse-object-id.pipe';

import { AssignmentsService } from './assignments.service';
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { CancelAssignmentDto } from './dto/cancel-assignment.dto';
import { RecordAttendanceDto } from './dto/record-attendance.dto';
@Controller('assignments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(MemberRole.COORDINATOR)
export class AssignmentsController {
  constructor(
    private readonly assignmentsService: AssignmentsService,
  ) {}

  // Volunteers apply for a position at an event.
  @Post()
  @Roles(MemberRole.VOLUNTEER)
  apply(
    @Body() dto: CreateAssignmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assignmentsService.apply(req.user!.sub, dto);
  }

  // Volunteers view their own applications and assignments.
  @Get('my')
  @Roles(MemberRole.VOLUNTEER)
  findMyAssignments(@Req() req: AuthenticatedRequest) {
    return this.assignmentsService.findMyAssignments(req.user!.sub);
  }

  // Coordinators view all assignments belonging to an event.
  @Get('event/:eventId')
  findEventAssignments(
    @Param('eventId', ParseObjectIdPipe) eventId: string,
  ) {
    return this.assignmentsService.findEventAssignments(eventId);
  }

  // Coordinators approve volunteer applications.
  @Patch(':id/approve')
  approve(@Param('id', ParseObjectIdPipe) id: string) {
    return this.assignmentsService.approve(id);
  }

  // Coordinators reject volunteer applications.
  @Patch(':id/reject')
  reject(@Param('id', ParseObjectIdPipe) id: string) {
    return this.assignmentsService.reject(id);
  }
  // Coordinators record attendance for volunteers after the event.
  @Patch(':id/attendance')
  recordAttendance(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: RecordAttendanceDto,
  ) {
    return this.assignmentsService.recordAttendance(id, dto);
  }

  // Volunteers cancel their own assignments; coordinators can cancel any.
  @Patch(':id/cancel')
  @Roles(MemberRole.VOLUNTEER, MemberRole.COORDINATOR)
  cancel(
    @Param('id', ParseObjectIdPipe) id: string,
    @Body() dto: CancelAssignmentDto = {},
    @Req() req: AuthenticatedRequest,
  ) {
    return this.assignmentsService.cancel(
      id,
      req.user!.sub,
      req.user!.role,
      dto.reason,
    );
  }
}
