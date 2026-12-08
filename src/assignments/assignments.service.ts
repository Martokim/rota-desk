import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import { Assignment, AssignmentDocument } from './schemas/assignment.schema';
import { CreateAssignmentDto } from './dto/create-assignment.dto';
import { RecordAttendanceDto } from './dto/record-attendance.dto';


import { MembersService } from '../members/members.service';
import { EventsService } from '../events/events.service';

import { MemberRole } from '../members/schemas/member.schema';
import { EventStatus } from '../events/schemas/event.schema';
import { AssignmentStatus } from './schemas/assignment.schema';

@Injectable()
export class AssignmentsService {
  constructor(
    @InjectModel(Assignment.name)
    private readonly assignmentModel: Model<AssignmentDocument>,

    private readonly membersService: MembersService,

    private readonly eventsService: EventsService,
  ) {}

  async apply(memberId: string, dto: CreateAssignmentDto) {
  // 1. Retrieve and validate the volunteer
  const member = await this.membersService.findById(memberId);

  if (!member) {
    throw new NotFoundException('Member not found');
  }

  if (member.role !== MemberRole.VOLUNTEER) {
    throw new ForbiddenException('Only volunteers can apply for events');
  }

  if (!member.isActive) {
    throw new ForbiddenException('Your account is inactive');
  }

  if (member.mustChangePassword) {
    throw new ForbiddenException(
      'You must change your password before applying',
    );
  }

  // 2. Retrieve and validate the event
  const event = await this.eventsService.findByIdForAssignment(dto.eventId);

  if (event.status !== EventStatus.PUBLISHED) {
    throw new BadRequestException(
      'Applications are only allowed for published events',
    );
  }

  if (event.startDate <= new Date()) {
    throw new BadRequestException(
      'Applications are not allowed after an event has started',
    );
  }

  // 3. Check that the position is required by this event
  const requiredPosition = event.requiredPositions.find(
    (item) => item.position.toString() === dto.positionId,
  );

  if (!requiredPosition) {
    throw new BadRequestException(
      'This position is not required for the selected event',
    );
  }

  // 4. Check that the volunteer is qualified for the position
  const isQualified = member.positions.some(
    (positionId) => positionId.toString() === dto.positionId,
  );

  if (!isQualified) {
    throw new ForbiddenException(
      'You are not qualified for this position',
    );
  }

  // 5. Check whether this member already has an assignment for this event
  const existingAssignment = await this.assignmentModel.findOne({
    event: event._id,
    member: member._id,
  });

  if (existingAssignment) {
    // Only rejected or cancelled applications can be submitted again
    if (
      ![
        AssignmentStatus.REJECTED,
        AssignmentStatus.CANCELLED,
      ].includes(existingAssignment.status)
    ) {
      throw new ConflictException(
        'You already have an active or existing assignment for this event',
      );
    }

    // Reuse the existing record when reapplying
    existingAssignment.position = new Types.ObjectId(dto.positionId);
    existingAssignment.eventStartDate = event.startDate;
    existingAssignment.eventEndDate = event.endDate;
    existingAssignment.status = AssignmentStatus.APPLIED;

    existingAssignment.cancellationReason = undefined;
    existingAssignment.attended = undefined;
    existingAssignment.attendanceRecordedAt = undefined;

    return existingAssignment.save();
  }

  // 6. Create a new application
  try {
    return await this.assignmentModel.create({
      member: member._id,
      event: event._id,
      position: new Types.ObjectId(dto.positionId),
      status: AssignmentStatus.APPLIED,
      eventStartDate: event.startDate,
      eventEndDate: event.endDate,
    });
  } catch (error: unknown) {
    // Handle simultaneous applications caught by the unique index
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new ConflictException(
        'You already have an assignment for this event',
      );
    }

    throw error;
  }
}

    findMyAssignments(memberId: string) {
    return this.assignmentModel
        .find({ member: memberId })
        .populate('event')
        .populate('position')
        .sort({ createdAt: -1 })
        .exec();
    }

    async findEventAssignments(eventId: string) {
  // 1. Verify that the event exists
  await this.eventsService.findByIdForAssignment(eventId);

  // 2. Retrieve all assignments for this event
  return this.assignmentModel
    .find({ event: eventId })
    .populate('member', 'firstName lastName email')
    .populate('position')
    .sort({ createdAt: -1 })
    .exec();
}
async approve(assignmentId: string) {
  // 1. Retrieve the application
  const assignment = await this.assignmentModel
    .findById(assignmentId)
    .exec();

  if (!assignment) {
    throw new NotFoundException('Assignment not found');
  }

  // 2. Only APPLIED assignments can be approved
  if (assignment.status !== AssignmentStatus.APPLIED) {
    throw new BadRequestException(
      'Only pending applications can be approved',
    );
  }

  // 3. Retrieve the event
  const event = await this.eventsService.findByIdForAssignment(
    assignment.event.toString(),
  );

  if (event.status !== EventStatus.PUBLISHED) {
    throw new BadRequestException(
      'Only published events can have applications approved',
    );
  }

  if (event.startDate <= new Date()) {
    throw new BadRequestException(
      'Applications cannot be approved after an event has started',
    );
  }

  // 4. Confirm that the position is still required
  const requiredPosition = event.requiredPositions.find(
    (item) =>
      item.position.toString() === assignment.position.toString(),
  );

  if (!requiredPosition) {
    throw new BadRequestException(
      'This position is no longer required for the event',
    );
  }

  // 5. Check available position capacity
  const acceptedCount = await this.assignmentModel.countDocuments({
    event: assignment.event,
    position: assignment.position,
    status: AssignmentStatus.ACCEPTED,
  });

  if (acceptedCount >= requiredPosition.slots) {
    throw new ConflictException(
      'All available slots for this position have been filled',
    );
  }

  // 6. Check for overlapping accepted assignments
  const overlappingAssignment = await this.assignmentModel.findOne({
    member: assignment.member,
    status: AssignmentStatus.ACCEPTED,
    _id: { $ne: assignment._id },
    eventStartDate: { $lt: assignment.eventEndDate },
    eventEndDate: { $gt: assignment.eventStartDate },
  });

  if (overlappingAssignment) {
    throw new ConflictException(
      'This volunteer already has an accepted assignment that overlaps with this event',
    );
  }

  // 7. Approve the application
  assignment.status = AssignmentStatus.ACCEPTED;

  return assignment.save();
}

async reject(assignmentId: string) {
  const assignment = await this.assignmentModel
    .findById(assignmentId)
    .exec();

  if (!assignment) {
    throw new NotFoundException('Assignment not found');
  }

  if (assignment.status !== AssignmentStatus.APPLIED) {
    throw new BadRequestException(
      'Only pending applications can be rejected',
    );
  }

  assignment.status = AssignmentStatus.REJECTED;

  return assignment.save();
}


async cancel(
  assignmentId: string,
  requestingMemberId: string,
  requestingRole: MemberRole,
  reason?: string,
) {
  const assignment = await this.assignmentModel
    .findById(assignmentId)
    .exec();

  if (!assignment) {
    throw new NotFoundException('Assignment not found');
  }

  // Volunteers can only cancel their own assignments.
  if (
    requestingRole === MemberRole.VOLUNTEER &&
    assignment.member.toString() !== requestingMemberId
  ) {
    throw new ForbiddenException(
      'You can only cancel your own assignments',
    );
  }

  if (
    assignment.status !== AssignmentStatus.APPLIED &&
    assignment.status !== AssignmentStatus.ACCEPTED
  ) {
    throw new BadRequestException(
      'Only pending or accepted assignments can be cancelled',
    );
  }

  assignment.status = AssignmentStatus.CANCELLED;

  if (reason) {
    assignment.cancellationReason = reason;
  }

  return assignment.save();
}

async recordAttendance(
  assignmentId: string,
  dto: RecordAttendanceDto,
) {
  // 1. Retrieve the assignment
  const assignment = await this.assignmentModel
    .findById(assignmentId)
    .exec();

  if (!assignment) {
    throw new NotFoundException('Assignment not found');
  }

  // 2. Only accepted assignments are eligible
  if (assignment.status !== AssignmentStatus.ACCEPTED) {
    throw new BadRequestException(
      'Attendance can only be recorded for accepted assignments',
    );
  }

  // 3. Retrieve the associated event
  const event = await this.eventsService.findByIdForAssignment(
    assignment.event.toString(),
  );

  // 4. Attendance can be recorded after the event ends
  // or when the event has explicitly been marked COMPLETED
  if (
    event.endDate > new Date() &&
    event.status !== EventStatus.COMPLETED
  ) {
    throw new BadRequestException(
      'Attendance can only be recorded after the event has ended',
    );
  }

  // 5. Save the attendance result and recording timestamp
  assignment.attended = dto.attended;
  assignment.attendanceRecordedAt = new Date();

  return assignment.save();
}

}