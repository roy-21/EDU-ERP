import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { fail, myTeacherId } from "../academics/academics.common";
import { calendarService, routineService } from "./schedule.service";

// Class routines (Classroom & Schedules) and the academic calendar (Attendance).
export const scheduleRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");

scheduleRouter.get("/schedule/routine/sections/:id", requirePermissionKey("classroom.read", "classroom.manage_routine", "attendance.read", "student.read"), route(async (req, res) => {
  send(res, 200, await routineService.ofSection(req.institutionId as string, req.params.id));
}));
scheduleRouter.put("/schedule/routine/sections/:id", requirePermissionKey("classroom.manage_routine"), route(async (req, res) => {
  send(res, 200, await routineService.save(actorOf(req), req.params.id, req.body));
}));
// A signed-in teacher's own week.
scheduleRouter.get("/schedule/routine/mine", route(async (req, res) => {
  const teacherId = await myTeacherId(req);
  if (!teacherId) fail(404, "This account is not linked to a teacher record.");
  send(res, 200, await routineService.ofTeacher(req.institutionId as string, teacherId as string));
}));

const readCalendar = requirePermissionKey("attendance.read", "attendance.manage_calendar", "classroom.read", "student.read");
scheduleRouter.get("/schedule/calendar", readCalendar, route(async (req, res) => {
  send(res, 200, await calendarService.list(req.institutionId as string, query(req, "from"), query(req, "to")));
}));
scheduleRouter.post("/schedule/calendar", requirePermissionKey("attendance.manage_calendar"), route(async (req, res) => send(res, 201, await calendarService.add(actorOf(req), req.body))));
scheduleRouter.put("/schedule/calendar/weekly-off", requirePermissionKey("attendance.manage_calendar"), route(async (req, res) => send(res, 200, await calendarService.setWeeklyOff(actorOf(req), req.body))));
scheduleRouter.put("/schedule/calendar/:id", requirePermissionKey("attendance.manage_calendar"), route(async (req, res) => send(res, 200, await calendarService.update(actorOf(req), req.params.id, req.body))));
scheduleRouter.delete("/schedule/calendar/:id", requirePermissionKey("attendance.manage_calendar"), route(async (req, res) => send(res, 200, await calendarService.remove(actorOf(req), req.params.id))));
