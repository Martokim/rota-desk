import { IsMongoId } from 'class-validator';

export class CreateAssignmentDto {
  @IsMongoId()
  eventId: string;

  @IsMongoId()
  positionId: string;
}