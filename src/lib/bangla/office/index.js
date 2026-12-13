// Bangla for the office pages. It is large, so it is fetched only on /admin and only by people who read Bangla.
import { guest } from "../guest";
import { hostel } from "./hostel";
import { parts } from "./parts";
import { people } from "./people";
import { running } from "./running";
import { server } from "./server";
import { stores } from "./stores";
import { study } from "./study";

export const office = { ...guest, ...server, ...parts, ...running, ...stores, ...hostel, ...study, ...people };
