"""
Voice Call Session Manager — Finite State Machine for Conversation Lifecycle

Responsibilities:
  - Tracks active and completed call sessions in-memory (production: voice_db)
  - Processes each caller utterance through the NLP pipeline
  - Detects objections/complaints and triggers auto-ticketing in Core ERP
  - Leaves a call-back request with the office when a caller asks for a person (calls cannot be transferred)
  - Generates contextual AI assistant responses (TTS-ready text)
"""

import re
import unicodedata
import uuid
import requests
from datetime import datetime, timezone
from typing import Dict, List, Optional, Sequence, Tuple

from app.models import CallbackRequest, CallComplaint, CallSession, TranscriptEntry, CallStatus
from app.config import voice_settings

# ─────────────────────────────────────────────────────────────────────
# In-Memory Session Store (replaced by voice_db in production)
# ─────────────────────────────────────────────────────────────────────
_sessions: Dict[str, CallSession] = {}


# ─────────────────────────────────────────────────────────────────────
# NLP Intent & Objection Patterns (local fast-path)
# For complex classification, delegates to AI Backend /api/v1/ai/nlp/classify-objection
# ─────────────────────────────────────────────────────────────────────
OBJECTION_PATTERNS = {
    # First, so a call about harassment that also mentions an exam or an absence is filed as harassment.
    "HARASSMENT_DISCIPLINE": [
        r"harass", r"ragging", r"bull(?:y|ied|ies)", r"threat", r"র[\u200c\u200d]?্যাগিং"
    ],
    "ATTENDANCE_DISPUTE": [
        r"absent", r"attendance", r"present.*but.*marked", r"biometric.*fail",
        r"rfid.*not.*work", r"হাজিরা", r"অনুপস্থিত"
    ],
    "GRADE_DISPUTE": [
        r"\bmarks?\b", r"grade", r"exam.*wrong", r"result.*(?:incorrect|wrong)",
        r"midterm.*error", r"মার্কস", r"পরীক্ষা"
    ],
    "FEE_DISPUTE": [
        r"\bfees?\b", r"tuition", r"double.*charge", r"refund", r"payment.*issue",
        r"বেতন", r"টাকা"
    ]
}

# The office handles an URGENT case first and gives it the shortest due date.
URGENT_CATEGORIES = {"HARASSMENT_DISCIPLINE"}

PERSON_ROUTING_PATTERNS = [
    r"\b(?:talk to|talk with|speak to|speak with|connect me to|connect me with|transfer (?:me|my call|this call|the call) to|call)\s+"
    r"(?:(?:mr|mrs|ms|dr|prof)\b\.?\s*)?([A-Za-z][A-Za-z\s]{1,29})",
    r"কথা বলতে চাই\s+([^।?!.,]+)",
    r"(?:^|[।?!.,])\s*(?:(?:আমি|দয়া করে|একটু)\s+)*([^।?!,]{2,40}?)(?:ের)?\s+(?:সাথে|সঙ্গে)\s+(?:একটু\s+)?কথা (?:বলতে চাই|বলব|বলবো)"
]
# Where a name ends: "Dr. Rahman about my son" is a request for "Rahman". A "name" that starts with one
# of these is not a request: "I call about my son", "please call me back".
NOT_IN_A_NAME = re.compile(
    r"\b(?:about|regarding|concerning|for|because|please|now|today|and|but|on|at|in|from|if|so|as|is|was|to|with|me|my|him|his|you|your|it|this|that|back|again)\b.*",
    re.IGNORECASE | re.DOTALL
)


# Whole words only: "hi" is also inside "this", "his" and "which".
GREETING = re.compile(r"\b(?:hello|hi|salam)\b|\bass?alam|হ্যালো")


def _detect_objections(text: str) -> List[str]:
    """Every complaint category the text mentions, in the order of OBJECTION_PATTERNS."""
    text_lower = text.lower()
    return [category for category, patterns in OBJECTION_PATTERNS.items()
            if any(re.search(pattern, text_lower) for pattern in patterns)]


# ─────────────────────────────────────────────────────────────────────
# Two complaints of the same kind in one call (say, the attendance of two children)
# ─────────────────────────────────────────────────────────────────────

def _nfc(text: str) -> str:
    """Bangla letters such as য় can be typed in two ways; this makes them one."""
    return unicodedata.normalize("NFC", text).lower()


def _pattern(text: str) -> "re.Pattern":
    return re.compile(_nfc(text))


# A Bangla word on its own: \b does not work next to Bangla vowel signs.
_BN = "(?<![\u0980-\u09ff])(?:{})(?![\u0980-\u09ff])"

CHILDREN = _pattern(r"\b(?:son|daughter|brother|sister|nephew|niece)(?=s?\b)|ছেলে|মেয়ে|ভাই(?!স)|বোন|ভাগ্নে|ভাগ্নি|ভাতিজা|ভাতিজি")
ANOTHER = _pattern(
    r"\b(?:another|second|third|separate|different|new|other|younger|elder|older)\s+"
    r"(?:complaint|objection|issue|problem|matter|case|child|kid|son|daughter|brother|sister|student|one)\b"
    r"|(?:আরেক|আরও এক|আরো এক|অন্য|আলাদা|দ্বিতীয়|নতুন|ছোট|বড়)(?:টা|টি|টার|টির|জন)?\s*(?:অভিযোগ|সমস্যা|বিষয়|ছেলে|মেয়ে|ভাই|বোন|সন্তান|বাচ্চা|ছাত্র)"
)
NOT_SEPARATE = _pattern(
    r"\b(?:not|isn't)\s+(?:an?\s+)?(?:new|separate|different|another)\b|(?:নতুন|আলাদা|অন্য)\s*(?:কোনো\s*)?(?:অভিযোগ\s*)?" + _BN.format("না|নয়|নেই"))
NOT_SAME = _pattern(r"\b(?:not|isn't)\s+(?:the\s+)?same\b|একই\s*(?:অভিযোগ\s*)?" + _BN.format("না|নয়"))
SEPARATE = _pattern(r"\b(?:separate|different|another)\b|" + _BN.format("আলাদা|নতুন"))
SAME = _pattern(r"\bsame\b|একই")
YES = _pattern(r"\b(?:yes|yeah|yep)\b|" + _BN.format("হ্যাঁ|হ্যা") + "|" + _BN.format("জি|জ্বি|জী|জ্বী") + r"(?![\s,]*না)")
NO = _pattern(r"\b(?:no|nope)\b|" + _BN.format("না"))


def _sounds_separate(text: str, earlier: List[CallComplaint]) -> bool:
    """True when the caller clearly means another case: "another complaint", or another child than
    in the complaints already made. Words used in those complaints before say nothing new."""
    said = _nfc(" / ".join(c.statement for c in earlier))
    text = _nfc(text)
    if set(ANOTHER.findall(text)) - set(ANOTHER.findall(said)):
        return True
    known = set(CHILDREN.findall(said))
    return bool(known and set(CHILDREN.findall(text)) - known)


def _is_separate_answer(text: str, earlier: List[CallComplaint]) -> Optional[bool]:
    """The caller's answer to "is it a separate complaint?"; None when it is neither yes nor no."""
    plain = _nfc(text)
    if NOT_SEPARATE.search(plain):
        return False
    if NOT_SAME.search(plain) or SEPARATE.search(plain) or _sounds_separate(text, earlier):
        return True
    if SAME.search(plain):
        return False
    yes, no = YES.search(plain), NO.search(plain)
    if yes and no:
        return yes.start() < no.start()
    return True if yes else False if no else None


def _detect_person_request(text: str) -> Optional[str]:
    """Extracts requested person name from caller utterance."""
    for pattern in PERSON_ROUTING_PATTERNS:
        match = re.search(pattern, text, re.IGNORECASE)
        name = NOT_IN_A_NAME.sub("", match.group(1)).strip() if match else ""
        if name:
            return name[:100]
    return None


def _institution_name(institution_id: str) -> str:
    """The institution's name from the Core ERP, or "" when it cannot be had: a call is answered either way."""
    try:
        resp = requests.get(
            f"{voice_settings.CORE_ERP_API_BASE}/institution/profile",
            headers={"X-Service-Token": voice_settings.SERVICE_SECRET, "X-Institution-Id": institution_id},
            timeout=3
        )
        if resp.status_code == 200:
            return resp.json()["data"]["institution"]["name"].strip()
        print(f"[VOICE] No institution name for the greeting: HTTP {resp.status_code}")
    except Exception as e:
        print(f"[VOICE] No institution name for the greeting: {e}")
    return ""


def welcome(session: CallSession) -> str:
    """Never says the institution's id: it means nothing to a caller."""
    return f"Assalamu Alaikum! Welcome to {session.institution_name or 'the Institution'} Voice Assistant."


def _complaint_response(complaint: CallComplaint, just_registered: bool) -> str:
    """What the caller hears about a complaint. Says "registered" only when the Core ERP took it,
    and gives no deadline: that depends on the kind of case and is set by the institution's office."""
    concern = complaint.category.replace("_", " ").title()
    if not complaint.ticket_id:
        return (
            f"I understand your concern regarding {concern}. "
            "I am sorry, I could not register your complaint in our system just now, "
            "so there is no reference number for it yet. "
            "Please call again later or contact the institution's office directly. "
        )
    reference = f"Your ticket reference number is: {complaint.reference}. " if complaint.reference else ""
    if just_registered:
        registered = (
            f"I understand your concern regarding {concern}. "
            "I have automatically registered a formal complaint ticket in our system. "
            "The institution's office will review your case. "
        )
    else:
        registered = f"Your complaint regarding {concern} from this call is already registered. "
    return registered + reference


def _generate_ai_response(session: CallSession, caller_message: str,
                          handled: Sequence[Tuple[CallComplaint, bool]] = (), asks_for_person: bool = False) -> str:
    """
    `handled`: the complaints this message is about, each with whether it was registered just now.
    Generates contextual TTS-ready response text.
    In production, this integrates with STT output → LLM → TTS synthesis pipeline.
    """
    msg_lower = caller_message.lower()

    # Greeting only: a caller who says hello and then the problem gets an answer to the problem
    if GREETING.search(msg_lower) and not handled and not session.unconfirmed and not asks_for_person:
        return (
            f"{welcome(session)} "
            "I am your AI-powered support agent. How may I help you today? "
            "You can ask about attendance, exam results or fees."
        )

    # A request for a person in this message is answered, also when the call has a complaint
    # Nothing here can transfer a call or reach that person, so neither is promised. A call-back is
    # promised only when the request really reached the office.
    transfer = ""
    if asks_for_person:
        name = session.target_person_requested
        callback = _callback_for(session, name)
        if callback:
            transfer = (
                f"I am sorry, I cannot connect you with {name} from this call. "
                "I have asked the institution's office to call you back about this on the number you are calling from. "
                f"Your call-back reference number is: {callback.reference}. "
            )
        else:
            transfer = (
                f"I am sorry, I cannot connect you with {name} from this call, "
                "and I could not leave a call-back request for you. Please contact the institution's office to reach them. "
            )

    # Objection detected (in this message, or the latest one of the call)
    if session.complaints:
        if not handled and not asks_for_person:
            category = session.unconfirmed.category if session.unconfirmed else session.complaints[-1].category
            handled = [(next(c for c in reversed(session.complaints) if c.category == category), False)]
        answer = "".join(_complaint_response(complaint, just_registered) for complaint, just_registered in handled)
        answer += transfer
        if not session.unconfirmed:
            return answer + "Is there anything else I can help with?"
        # Always the last thing said while it is open, so the caller's next yes or no answers it.
        concern = session.unconfirmed.category.replace("_", " ").title()
        return answer + (
            f"You also told me more regarding {concern}. Is that a separate complaint? It is not registered separately yet. "
            "Please say yes to register it with its own number, or no if it is the same complaint."
        )

    # Person requested
    if transfer:
        return transfer + "Is there anything else I can help with?"

    # General inquiry
    return (
        "Thank you for your message. Could you please provide more details about your inquiry? "
        "For example, are you calling about attendance records, examination results or fee payments?"
    )


def _add_statement(complaint: CallComplaint, caller_message: str) -> None:
    complaint.statement = f"{complaint.statement} / {caller_message}" if complaint.statement else caller_message


def _handle_complaints(session: CallSession, caller_message: str, auto_ticket: bool) -> List[Tuple[CallComplaint, bool]]:
    """
    Finds the complaints in the message and gives each its own ticket.
    A category that is already registered in this call needs care: the caller may be saying more about
    the same complaint, or making a second one. A clear sign (another child, "another complaint") registers
    it; otherwise the caller is asked, so nothing is dropped and nothing is registered twice.
    Returns the complaints to answer about, each with whether it was registered just now.
    """
    def of(category: str) -> List[CallComplaint]:
        return [c for c in session.complaints if c.category == category]

    def register(complaint: CallComplaint) -> None:
        if not any(c is complaint for c in session.complaints):
            session.complaints.append(complaint)
            session.detected_intent = f"OBJECTION:{complaint.category}"
        if auto_ticket:
            complaint.ticket_id, complaint.reference = _auto_create_erp_ticket(session, complaint.category, complaint.statement)
        handled.append((complaint, bool(complaint.ticket_id)))

    handled: List[Tuple[CallComplaint, bool]] = []

    # The answer to "is that a separate complaint?"
    pending = session.unconfirmed
    separate = _is_separate_answer(caller_message, of(pending.category)) if pending else None
    if separate is not None:
        session.unconfirmed = None
        if separate:
            if len(caller_message.split()) > 2:
                _add_statement(pending, caller_message)
            register(pending)
        else:
            handled.append((of(pending.category)[-1], False))

    # What else the message is about. One that is not registered yet goes before one that is.
    answered = {complaint.category for complaint, _ in handled}
    categories = [c for c in _detect_objections(caller_message) if c not in answered]
    new = next((c for c in categories if not of(c) or any(not made.ticket_id for made in of(c))), None)
    if new:
        complaint = next((c for c in of(new) if not c.ticket_id), None) or CallComplaint(category=new)
        _add_statement(complaint, caller_message)
        register(complaint)
    elif session.complaints and (categories or not handled):
        category = categories[0] if categories else session.complaints[-1].category
        clear = _sounds_separate(caller_message, of(category))
        if categories and clear:
            register(CallComplaint(category=category, statement=caller_message))
        elif (categories or clear) and of(category)[-1].ticket_id:  # "my daughter too" names no category
            if not pending or pending.category != category:
                session.unconfirmed = CallComplaint(category=category)
            _add_statement(session.unconfirmed, caller_message)

    if session.complaints:
        session.is_objection_detected = True
        session.objection_category = session.complaints[0].category
        session.erp_ticket_id = session.complaints[0].ticket_id
    return handled


def _callback_for(session: CallSession, person: str) -> Optional[CallbackRequest]:
    return next((c for c in session.callbacks if c.person.lower() == person.lower()), None)


def _request_callback(session: CallSession, person: str, caller_message: str) -> None:
    """
    Calls Core ERP Backend POST /api/v1/voice/callbacks, so the office rings the caller back.
    Adds the request to the session only when the Core ERP took it. Asking for the same person
    again in this call is the same request.
    """
    if _callback_for(session, person):
        return
    if len(re.sub(r"\D", "", session.caller_phone or "")) < 6:
        print("[VOICE] No call-back request: the caller's number is not known")
        return
    try:
        resp = requests.post(
            f"{voice_settings.CORE_ERP_API_BASE}/voice/callbacks",
            json={
                "callerPhone": session.caller_phone,
                "callerName": (session.caller_name or "")[:150],
                "requestedPerson": person,
                "reason": caller_message[:1000],
                "callSessionId": session.id
            },
            headers={
                "Content-Type": "application/json",
                "X-Service-Token": voice_settings.SERVICE_SECRET,
                "X-Institution-Id": session.institution_id
            },
            timeout=5
        )
        reference = (resp.json().get("data") or {}).get("referenceNo") if resp.status_code in (200, 201) else None
        if reference:
            session.callbacks.append(CallbackRequest(person=person, reference=reference))
        else:
            print(f"[VOICE] Call-back request was not accepted: HTTP {resp.status_code}")
    except Exception as e:
        print(f"[VOICE] Call-back request failed: {e}")


def _auto_create_erp_ticket(session: CallSession, category: str, caller_message: str) -> Tuple[Optional[str], Optional[str]]:
    """
    Calls Core ERP Backend POST /api/v1/objections to auto-file a tracked ticket.
    Returns (ticket ID, reference number) on success, (None, None) on failure.
    """
    try:
        payload = {
            "institutionId": session.institution_id,
            "source": "AI_VOICE_CALL",
            "category": category,
            "severity": "URGENT" if category in URGENT_CATEGORIES else "HIGH",
            "title": f"Voice Call Objection: {category.replace('_', ' ').title()}",
            "description": (
                f"Auto-generated from Voice AI call session {session.id}.\n"
                f"Caller: {session.caller_name or 'Unknown'} ({session.caller_phone or 'N/A'})\n"
                f"Channel: {session.channel.value}\n"
                f"Caller statement: \"{caller_message[:3000]}\""
            ),
            "callSessionId": session.id
        }

        resp = requests.post(
            f"{voice_settings.CORE_ERP_API_BASE}/objections",
            json=payload,
            headers={
                "Content-Type": "application/json",
                "X-Service-Token": voice_settings.SERVICE_SECRET,
                "X-Institution-Id": session.institution_id
            },
            timeout=5
        )

        if resp.status_code in (200, 201):
            ticket = resp.json().get("data") or {}
            return ticket.get("id"), ticket.get("referenceNo")
        print(f"[VOICE] ERP ticket was not accepted: HTTP {resp.status_code}")

    except Exception as e:
        print(f"[VOICE] ERP ticket creation failed: {e}")

    return None, None


# ─────────────────────────────────────────────────────────────────────
# Public Session API
# ─────────────────────────────────────────────────────────────────────

def create_session(institution_id: str, caller_phone: str, channel: str,
                   caller_name: Optional[str] = None) -> CallSession:
    session = CallSession(
        institution_id=institution_id,
        institution_name=_institution_name(institution_id),
        caller_phone=caller_phone,
        caller_name=caller_name,
        channel=channel
    )
    _sessions[session.id] = session
    return session


def process_caller_utterance(session_id: str, caller_message: str,
                              auto_ticket: bool = True) -> Tuple[CallSession, str]:
    """
    Core conversation turn processor:
      1. Log caller transcript
      2. Detect objection / person routing
      3. If objection → auto-create Core ERP ticket
      4. Generate AI response
      5. Log AI response transcript
      6. Return updated session + response text
    """
    session = _sessions.get(session_id)
    if not session:
        raise ValueError(f"Session {session_id} not found")

    # 1. Log caller message
    session.transcript.append(TranscriptEntry(speaker="CALLER", message=caller_message))

    # 2. Detect objections  3. Auto-create tickets in Core ERP
    handled = _handle_complaints(session, caller_message, auto_ticket)

    # 2b. Detect person routing request
    person = _detect_person_request(caller_message)
    if person:
        if person != session.target_person_requested:
            session.target_person_requested = person
            session.detected_intent = f"ROUTE_TO:{person}"
        if auto_ticket:
            _request_callback(session, person, caller_message)
        session.transfer_status = "CALLBACK_REQUESTED" if _callback_for(session, person) else "NOT_AVAILABLE"

    # 4. Generate response
    ai_response = _generate_ai_response(session, caller_message, handled, bool(person))

    # 5. Log AI response
    session.transcript.append(TranscriptEntry(speaker="AI_ASSISTANT", message=ai_response))

    return session, ai_response


def end_session(session_id: str) -> Optional[CallSession]:
    session = _sessions.get(session_id)
    if session:
        session.status = CallStatus.COMPLETED
        session.ended_at = datetime.now(timezone.utc).isoformat()
        turns = len(session.transcript)
        session.duration_seconds = turns * 8  # ~8 seconds per conversational turn estimate
    return session


def get_session(session_id: str) -> Optional[CallSession]:
    return _sessions.get(session_id)


def get_all_sessions(institution_id: Optional[str] = None,
                     has_objection: Optional[bool] = None,
                     limit: int = 20) -> List[CallSession]:
    results = list(_sessions.values())
    if institution_id:
        results = [s for s in results if s.institution_id == institution_id]
    if has_objection is not None:
        results = [s for s in results if s.is_objection_detected == has_objection]
    results.sort(key=lambda s: s.started_at, reverse=True)
    return results[:limit]
