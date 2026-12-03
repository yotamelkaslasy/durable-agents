import { useParams } from "react-router";
import { ScheduleDetails } from "../../../features/schedules/ui/schedule-details.tsx";
export default function ScheduleDetailsRoute() {
  const { taskId } = useParams();
  return <ScheduleDetails key={taskId} taskId={taskId ?? ""} />;
}
