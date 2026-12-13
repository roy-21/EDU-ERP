import { Request, Router } from "express";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { perMinute } from "../../middleware/rate-limit";
import { actorOf } from "../identity/identity.controller";
import { adviceService } from "./advice.service";
import { boardService } from "./board.service";
import { earlyWarningService } from "./early-warning.service";
import { attendanceAhead, attendanceOfSection, learningGaps, resultsAhead } from "./learning.service";
import { studentAnalytics } from "./students.service";

// Module 23, AI Analytics, for a school's own staff. Teachers see their own classes; the boards need view_all.
export const analyticsRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const sees = requirePermissionKey("ai-analytics.read", "ai-analytics.view_all");

analyticsRouter.get("/analytics/early-warning", sees, route(async (req, res) =>
  send(res, 200, await earlyWarningService.list(req, { level: query(req, "level"), sectionId: query(req, "section") }))));
analyticsRouter.get("/analytics/early-warning/students/:id", sees, route(async (req, res) => send(res, 200, await earlyWarningService.history(req, req.params.id))));
// Student Management's own pages: for anyone who may read student records.
const students = requirePermissionKey("student.read");
analyticsRouter.get("/student-analytics", students, route(async (req, res) => send(res, 200, await studentAnalytics.overview(req, query(req, "section")))));
analyticsRouter.get("/student-analytics/:id", students, route(async (req, res) => send(res, 200, await studentAnalytics.one(req, req.params.id))));
analyticsRouter.get("/analytics/attendance", sees, route(async (req, res) => send(res, 200, await attendanceAhead(req))));
analyticsRouter.get("/analytics/attendance/sections/:id", sees, route(async (req, res) => send(res, 200, await attendanceOfSection(req, req.params.id, Number(query(req, "minimum") || 75)))));
analyticsRouter.get("/analytics/results", sees, route(async (req, res) => send(res, 200, await resultsAhead(req, query(req, "class")))));
analyticsRouter.get("/analytics/gaps", sees, route(async (req, res) => send(res, 200, await learningGaps(req, query(req, "class")))));
analyticsRouter.get("/analytics/advice", sees, route(async (req, res) => send(res, 200, await adviceService.list(req))));
analyticsRouter.post("/analytics/advice", sees, route(async (req, res) => send(res, 200, await adviceService.mark(req, actorOf(req), req.body))));
analyticsRouter.get("/analytics/boards/:kind", requirePermissionKey("ai-analytics.view_all"), route(async (req, res) => send(res, 200, await boardService.board(actorOf(req), req.params.kind))));
analyticsRouter.post("/analytics/ask", perMinute(6), sees, route(async (req, res) => send(res, 200, await boardService.ask(actorOf(req), req.body))));
