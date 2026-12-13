import { Request, Response, Router } from "express";
import { route, send } from "../hostel/hostel.common";
import { myTeacherId } from "../academics/academics.common";
import { postgresService } from "../../database/postgres";
import { chatService, TeacherCaller } from "./chat.service";
import { notificationService } from "../notifications/notifications.service";

// The teacher's side of guardian messages, and every user's notifications.
export const chatRouter = Router();

const teacherOf = async (req: Request): Promise<TeacherCaller | null> => {
  const teacherId = await myTeacherId(req);
  if (!teacherId) return null;
  const name = (await postgresService.query("SELECT full_name FROM acad_teachers WHERE id = $1", [teacherId])).rows[0]?.full_name;
  return { institutionId: req.institutionId as string, userId: req.user!.userId, teacherId, fullName: name || req.user!.fullName || "Teacher" };
};

const asTeacher = (handler: (caller: TeacherCaller, req: Request, res: Response) => Promise<void>) =>
  route(async (req: Request, res: Response) => {
    const caller = await teacherOf(req);
    if (!caller) {
      res.status(403).json({ success: false, statusCode: 403, error: "Guardian messages are for teachers. Your account is not linked to a teacher record." });
      return;
    }
    await handler(caller, req, res);
  });

chatRouter.get("/chat/threads", asTeacher(async (caller, _req, res) => send(res, 200, await chatService.teacherThreads(caller))));
chatRouter.get("/chat/contacts", asTeacher(async (caller, _req, res) => send(res, 200, await chatService.teacherContacts(caller))));
chatRouter.post("/chat/threads", asTeacher(async (caller, req, res) => send(res, 200, await chatService.teacherOpen(caller, req.body))));
chatRouter.get("/chat/threads/:id", asTeacher(async (caller, req, res) => send(res, 200, await chatService.teacherThread(caller, String(req.params.id), req.query.before))));
chatRouter.post("/chat/threads/:id/messages", asTeacher(async (caller, req, res) => send(res, 201, await chatService.teacherSend(caller, String(req.params.id), req.body?.body))));

chatRouter.get("/notifications", route(async (req, res) => send(res, 200, await notificationService.list(req.user!.userId, Number(req.query.limit) || 30))));
chatRouter.post("/notifications/read", route(async (req, res) => send(res, 200, await notificationService.markRead(req.user!.userId, req.body?.ids))));
chatRouter.get("/notifications/preferences", route(async (req, res) => send(res, 200, await notificationService.preferences(req.user!.userId))));
chatRouter.put("/notifications/preferences", route(async (req, res) => send(res, 200, await notificationService.setPreferences(req.user!.userId, req.body))));
