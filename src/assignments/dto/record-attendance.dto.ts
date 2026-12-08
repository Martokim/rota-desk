
import { IsBoolean } from 'class-validator';

export class RecordAttendanceDto {
  @IsBoolean()
  attended: boolean;
}
