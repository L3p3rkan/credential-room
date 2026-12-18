import { Router, type IRouter } from "express";
import healthRouter from "./health";
import credentialManagerRouter from "./credential-manager";
import emailSettingsRouter from "./email-settings";

const router: IRouter = Router();

router.use(healthRouter);
router.use(credentialManagerRouter);
router.use(emailSettingsRouter);

export default router;
