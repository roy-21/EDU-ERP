"""
Voice Assistant Backend — Unit Tests (No Core ERP dependency)
Tests session management, NLP objection detection, and person routing locally.
"""

import pytest
import requests
from fastapi.testclient import TestClient
from app import session_manager
from app.config import settings
from app.main import app

# Only the Core ERP calls this service, always with the service token.
client = TestClient(app, headers={"X-Service-Token": settings.SERVICE_SECRET})


class FakeResponse:
    def __init__(self, status_code, body=None):
        self.status_code = status_code
        self._body = body or {}

    def json(self):
        return self._body


@pytest.fixture(autouse=True)
def core_erp(monkeypatch):
    """Stands in for the Core ERP: its POST routes make real cases and call-back requests, so no test may reach it."""
    core = {"reply": FakeResponse(201, {"data": {"id": "6f1c-uuid", "referenceNo": "ACH-202612-000123"}}), "calls": [],
            "profile": FakeResponse(200, {"data": {"institution": {"id": "test-voice", "name": "Green Valley School"}}}),
            "callback": FakeResponse(201, {"data": {"id": "cb-uuid", "referenceNo": "CBK-202612-000009"}}), "callbacks": []}

    def post(url, **kwargs):
        if url.endswith("/voice/callbacks"):
            core["callbacks"].append(kwargs["json"])
            if isinstance(core["callback"], Exception):
                raise core["callback"]
            return core["callback"]
        assert url.endswith("/objections")
        core["calls"].append((url, kwargs))
        if isinstance(core["reply"], Exception):
            raise core["reply"]
        return core["reply"]

    def get(url, **kwargs):
        assert url.endswith("/institution/profile")
        if isinstance(core["profile"], Exception):
            raise core["profile"]
        return core["profile"]

    monkeypatch.setattr(session_manager.requests, "post", post)
    monkeypatch.setattr(session_manager.requests, "get", get)
    return core


def complaint_reply():
    res = client.post("/api/v1/voice/simulate/call", json={
        "institution_id": "test-voice", "messages": ["My son was marked absent but he attended the class."]})
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["objection_detected"] is True
    return data, data["conversation"][0]["ai_response"]


def test_registered_complaint_gives_the_caller_the_reference_the_office_uses(core_erp):
    data, reply = complaint_reply()
    assert len(core_erp["calls"]) == 1
    assert "registered a formal complaint" in reply
    assert "ACH-202612-000123" in reply
    assert "6f1c-uuid" not in reply
    assert data["erp_ticket_id"] == "6f1c-uuid"


@pytest.mark.parametrize("failure", [
    FakeResponse(409, {"error": "This institution does not handle grievances here."}),
    FakeResponse(500),
    FakeResponse(201, {"data": None}),
    requests.ConnectionError("Core ERP is down"),
])
def test_caller_is_told_when_the_complaint_could_not_be_registered(core_erp, failure):
    core_erp["reply"] = failure
    data, reply = complaint_reply()
    assert "could not register" in reply
    assert "have automatically registered" not in reply
    assert "has been notified" not in reply
    assert "pending" not in reply
    assert data["erp_ticket_id"] is None


def simulate(*messages, **call):
    res = client.post("/api/v1/voice/simulate/call", json={"institution_id": "test-voice", "messages": list(messages), **call})
    assert res.status_code == 200
    data = res.json()["data"]
    return data, [turn["ai_response"] for turn in data["conversation"]]


def numbered(core):
    """The stand-in gives each case its own number, like the real one."""
    class Core(FakeResponse):
        def json(self):
            n = len(core["calls"])
            return {"data": {"id": f"uuid-{n}", "referenceNo": f"REF-{n}"}}
    core["reply"] = Core(201)


def filed_categories(core):
    return [kwargs["json"]["category"] for _, kwargs in core["calls"]]


def test_each_complaint_in_a_call_gets_its_own_ticket(core_erp):
    numbered(core_erp)
    # The second message also names the first complaint; the fee is what is new in it.
    data, replies = simulate("My son was marked absent but he attended the class.",
                             "The fee was charged twice in the month he was absent.",
                             "Thank you.")
    assert filed_categories(core_erp) == ["ATTENDANCE_DISPUTE", "FEE_DISPUTE"]
    assert "charged twice" in core_erp["calls"][1][1]["json"]["description"]
    assert "Attendance Dispute" in replies[0] and "REF-1" in replies[0]
    assert "Fee Dispute" in replies[1] and "REF-2" in replies[1] and "REF-1" not in replies[1]
    assert "already registered" in replies[2] and "REF-2" in replies[2]
    assert [c["reference"] for c in data["complaints"]] == ["REF-1", "REF-2"]
    assert (data["objection_category"], data["erp_ticket_id"]) == ("ATTENDANCE_DISPUTE", "uuid-1")


def test_same_complaint_again_is_not_registered_twice(core_erp):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "The fee was charged twice.", "He was not absent that day.")
    assert filed_categories(core_erp) == ["ATTENDANCE_DISPUTE", "FEE_DISPUTE"]
    assert "already registered" in replies[2] and "REF-1" in replies[2]


def statements(core):
    return [kwargs["json"]["description"].split("Caller statement: ")[1] for _, kwargs in core["calls"]]


@pytest.mark.parametrize("first,second", [
    ("My son was marked absent.", "My daughter was marked absent too."),
    ("My son's fee was charged twice.", "I have another complaint about the fee."),
    ("My son was marked absent.", "My younger son was also marked absent."),
    ("আমার ছেলেকে অনুপস্থিত দেখিয়েছে।", "আমার মেয়েকেও অনুপস্থিত দেখিয়েছে।"),
    ("আমার ছেলেকে অনুপস্থিত দেখিয়েছে।", "হাজিরা নিয়ে আরেকটা অভিযোগ আছে।"),
])
def test_clearly_second_complaint_of_the_same_kind_gets_its_own_ticket(core_erp, first, second):
    numbered(core_erp)
    data, replies = simulate(first, second)
    assert statements(core_erp) == [f'"{first}"', f'"{second}"']
    assert "have automatically registered" in replies[1] and "REF-2" in replies[1] and "REF-1" not in replies[1]
    assert [c["reference"] for c in data["complaints"]] == ["REF-1", "REF-2"]


@pytest.mark.parametrize("answer,separate", [
    ("Yes.", True), ("Yes, no problem.", True), ("No, it is separate.", True), ("It is not the same.", True), ("No, it is about my daughter.", True),
    ("হ্যাঁ", True), ("জি", True), ("আলাদা", True), ("একই না", True),
    ("No.", False), ("Yes, the same one.", False), ("It is not a separate complaint.", False),
    ("না", False), ("জি না", False), ("একই অভিযোগ", False), ("আলাদা নয়", False),
])
def test_unclear_second_complaint_is_asked_about(core_erp, answer, separate):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "He was marked absent on Monday.", answer, "Thank you.")
    assert "REF-1" in replies[1] and "not registered separately yet" in replies[1]
    assert len(core_erp["calls"]) == (2 if separate else 1)
    if separate:
        assert "He was marked absent on Monday." in statements(core_erp)[1]
        assert "have automatically registered" in replies[2] and "REF-2" in replies[2]
    else:
        assert "already registered" in replies[2] and "REF-1" in replies[2]
    assert "separate complaint?" not in replies[2] and "separate complaint?" not in replies[3]


def test_question_stays_open_until_it_is_answered(core_erp):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "He was marked absent on Monday.", "Hello?",
                          "The fee was charged twice.", "Yes.")
    assert "separate complaint?" in replies[2]
    assert "Fee Dispute" in replies[3] and "REF-2" in replies[3] and replies[3].endswith("or no if it is the same complaint.")
    assert "Attendance Dispute" in replies[4] and "REF-3" in replies[4]
    assert filed_categories(core_erp) == ["ATTENDANCE_DISPUTE", "FEE_DISPUTE", "ATTENDANCE_DISPUTE"]


def test_answer_and_a_new_complaint_in_one_message(core_erp):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "He was marked absent on Monday.", "No. But the fee was charged twice.")
    assert filed_categories(core_erp) == ["ATTENDANCE_DISPUTE", "FEE_DISPUTE"]
    assert "REF-1" in replies[2] and "REF-2" in replies[2]


def test_second_child_without_naming_the_problem_is_asked_about(core_erp):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "And my daughter too.", "Yes.")
    assert "separate complaint?" in replies[1]
    assert statements(core_erp)[1] == '"And my daughter too."'


def test_failed_complaint_keeps_what_was_said_first(core_erp):
    core_erp["reply"] = FakeResponse(500)
    session = session_manager.create_session("test-voice", "", "TWILIO")
    session_manager.process_caller_utterance(session.id, "My son was marked absent.")
    numbered(core_erp)
    _, reply = session_manager.process_caller_utterance(session.id, "My daughter was marked absent too.")
    assert "have automatically registered" in reply
    assert statements(core_erp)[-1] == '"My son was marked absent. / My daughter was marked absent too."'


@pytest.mark.parametrize("message,name", [
    ("Connect me to Dr. Rahman", "Rahman"),
    ("I want to talk to Dr. Rafiqul Islam about my project.", "Rafiqul Islam"),
    ("Can I speak with the principal please?", "the principal"),
    ("Please transfer me to Mrs. Drishti Sen.", "Drishti Sen"),
    ("Please call Karim.", "Karim"),
    ("আমি রহমানের সাথে কথা বলতে চাই।", "রহমান"),
    ("প্রিন্সিপালের সঙ্গে একটু কথা বলতে চাই", "প্রিন্সিপাল"),
])
def test_asking_for_a_person_after_a_complaint_is_answered(core_erp, message, name):
    numbered(core_erp)
    data, replies = simulate("My son was marked absent.", message)
    assert replies[1].startswith(f"I am sorry, I cannot connect you with {name} from this call")
    assert "already registered" not in replies[1]
    assert data["target_person_requested"] == name
    assert len(core_erp["calls"]) == 1


def test_the_person_asked_for_last_is_the_one_named(core_erp):
    data, replies = simulate("Connect me to Dr. Rahman.", "Connect me to Mr. Karim.")
    assert "connect you with Karim from" in replies[1]
    assert data["target_person_requested"] == "Karim"


def test_complaint_and_a_person_in_one_message_are_both_answered(core_erp):
    numbered(core_erp)
    _, (reply,) = simulate("My son was marked absent, connect me to Dr. Rahman.")
    assert "REF-1" in reply and "connect you with Rahman from" in reply


def test_asking_for_a_person_keeps_the_open_question(core_erp):
    numbered(core_erp)
    _, replies = simulate("My son was marked absent.", "He was marked absent on Monday.", "Connect me to Dr. Rahman.", "Yes.")
    assert "connect you with Rahman from" in replies[2]
    assert replies[2].endswith("or no if it is the same complaint.")
    assert "REF-2" in replies[3]


@pytest.mark.parametrize("message", ["I call about my son.", "Please call me back.", "Basically nothing more.", "Thank you."])
def test_the_word_call_alone_asks_for_nobody(core_erp, message):
    numbered(core_erp)
    data, replies = simulate("My son was marked absent.", message)
    assert data["target_person_requested"] is None
    assert "REF-1" in replies[1]


def test_second_complaint_that_fails_does_not_borrow_the_first_number(core_erp):
    numbered(core_erp)
    session = session_manager.create_session("test-voice", "", "TWILIO")
    session_manager.process_caller_utterance(session.id, "My son was marked absent.")
    core_erp["reply"] = FakeResponse(500)
    _, reply = session_manager.process_caller_utterance(session.id, "The fee was charged twice.")
    assert "could not register" in reply and "REF-" not in reply
    # Said again once the Core ERP is back, it is registered.
    numbered(core_erp)
    _, reply = session_manager.process_caller_utterance(session.id, "I said the fee was charged twice.")
    assert "have automatically registered" in reply and "REF-3" in reply


@pytest.mark.parametrize("message", [
    "This exam result is wrong, his name is missing.",
    "This result is wrong.",
    "Hello, my daughter's exam marks are wrong.",
    "Assalamu alaikum, the exam marks are wrong.",
])
def test_complaint_is_answered_with_its_number_not_a_greeting(core_erp, message):
    _, (reply,) = simulate(message)
    assert "Welcome" not in reply
    assert "ACH-202612-000123" in reply


@pytest.mark.parametrize("message,greeted", [
    ("Hello", True), ("Hi!", True), ("Assalamualaikum", True), ("Asalamu alaikum", True), ("Salam", True), ("হ্যালো", True),
    ("Which papers do I bring for this?", False), ("Hi, I want to talk to Dr. Rafiqul Islam.", False),
])
def test_greeting_is_only_for_a_greeting(core_erp, message, greeted):
    _, (reply,) = simulate(message)
    assert ("Welcome" in reply) is greeted
    assert core_erp["calls"] == []


@pytest.mark.parametrize("message", ["I feel you can help me.", "I have some remarks."])
def test_words_that_only_contain_a_complaint_word_open_no_case(core_erp, message):
    simulate(message)
    assert core_erp["calls"] == []


def greetings():
    """What a caller hears first from the gateway, and in answer to a hello."""
    res = client.post("/api/v1/voice/webhook/inbound", json={"institution_id": "test-voice", "caller_phone": ""})
    return [res.json()["data"]["greeting"], simulate("Hello")[1][0]]


def test_greeting_says_the_name_of_the_institution():
    for greeting in greetings():
        assert "Welcome to Green Valley School Voice Assistant." in greeting
        assert "test-voice" not in greeting


@pytest.mark.parametrize("profile", [
    FakeResponse(404), FakeResponse(200, {"data": None}), FakeResponse(200, {"data": {"institution": {"name": None}}}),
    requests.ConnectionError("Core ERP is down"),
])
def test_greeting_without_a_name_never_says_the_id(core_erp, profile):
    core_erp["profile"] = profile
    for greeting in greetings():
        assert "Welcome to the Institution Voice Assistant." in greeting
        assert "test-voice" not in greeting


@pytest.mark.parametrize("message,category,severity", [
    ("My son is a victim of ragging.", "HARASSMENT_DISCIPLINE", "URGENT"),
    ("My son is being bullied.", "HARASSMENT_DISCIPLINE", "URGENT"),
    ("He is absent since the exam because seniors threatened him.", "HARASSMENT_DISCIPLINE", "URGENT"),
    ("আমার ছেলে র\u200d্যাগিং এর শিকার", "HARASSMENT_DISCIPLINE", "URGENT"),
    ("আমার ছেলে র\u200c্যাগিং এর শিকার", "HARASSMENT_DISCIPLINE", "URGENT"),
    ("My son was marked absent.", "ATTENDANCE_DISPUTE", "HIGH"),
])
def test_harassment_is_filed_as_urgent(core_erp, message, category, severity):
    simulate(message)
    (_, kwargs), = core_erp["calls"]
    assert (kwargs["json"]["category"], kwargs["json"]["severity"]) == (category, severity)


def test_caller_is_not_promised_a_deadline(core_erp):
    _, replies = simulate("My son was marked absent.", "Thank you.")
    assert all("hour" not in reply and " day" not in reply for reply in replies)


def test_voice_health():
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    data = res.json()
    assert data["data"]["service"] == "voice-assistant-backend"
    assert data["data"]["status"] == "HEALTHY"
    assert "Auto-Objection Detection" in data["data"]["capabilities"]


def test_inbound_webhook_creates_session():
    payload = {
        "institution_id": "inst-001",
        "caller_phone": "+8801711223344",
        "channel": "TWILIO",
        "caller_name": "Mrs. Fatima Begum"
    }
    res = client.post("/api/v1/voice/webhook/inbound", json=payload)
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert "session_id" in data["data"]
    assert data["data"]["status"] == "IN_PROGRESS"


def test_simulate_call_detects_attendance_objection():
    """
    Simulates a guardian calling about attendance dispute.
    Verifies NLP objection detection fires correctly.
    The Core ERP is a stand-in (see core_erp above).
    """
    payload = {
        "institution_id": "inst-001",
        "caller_phone": "+8801799887766",
        "caller_name": "Mr. Karim Hossain",
        "channel": "TWILIO",
        "messages": [
            "Hello, I am calling about my son's attendance.",
            "He was marked absent on October 28 but he attended the class. The biometric system failed."
        ]
    }
    res = client.post("/api/v1/voice/simulate/call", json=payload)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["objection_detected"] is True
    assert data["objection_category"] == "ATTENDANCE_DISPUTE"
    assert data["status"] == "COMPLETED"
    assert len(data["conversation"]) == 2
    assert len(data["full_transcript"]) == 4  # 2 caller + 2 AI responses


def test_simulate_call_detects_person_routing():
    """Simulates a caller requesting to speak with a specific faculty member."""
    payload = {
        "institution_id": "inst-001",
        "caller_phone": "+8801888999000",
        "caller_name": "Student Imran",
        "channel": "WEBRTC_WEB",
        "messages": [
            "Hi, I want to talk to Dr. Rafiqul Islam about my project."
        ]
    }
    res = client.post("/api/v1/voice/simulate/call", json=payload)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["target_person_requested"] is not None
    assert "Rafiqul Islam" in data["target_person_requested"]
    assert data["transfer_status"] == "CALLBACK_REQUESTED"
    # What is promised is the call-back the office really has.
    reply = data["conversation"][0]["ai_response"]
    assert "cannot connect you with Rafiqul Islam" in reply and "call you back" in reply
    for promise in ("I will", "SMS", "email", "hold"):
        assert promise not in reply


PHONE = {"caller_phone": "+8801711000001", "caller_name": "Mina Das"}


def test_call_back_request_reaches_the_office(core_erp):
    numbered(core_erp)
    data, replies = simulate("My son was marked absent.", "Connect me to Dr. Rahman.", "Please, I want to talk to Rahman!", **PHONE)
    sent, = core_erp["callbacks"]
    assert sent.pop("callSessionId") == data["session_id"]
    assert sent == {"callerPhone": "+8801711000001", "callerName": "Mina Das", "requestedPerson": "Rahman", "reason": "Connect me to Dr. Rahman."}
    for reply in replies[1:]:
        assert "call you back" in reply and "CBK-202612-000009" in reply and "could not" not in reply
    assert data["transfer_status"] == "CALLBACK_REQUESTED"
    assert data["callbacks"] == [{"person": "Rahman", "reference": "CBK-202612-000009"}]


def test_each_person_gets_a_call_back_request(core_erp):
    simulate("Connect me to Dr. Rahman.", "Connect me to Mr. Karim.", **PHONE)
    assert [sent["requestedPerson"] for sent in core_erp["callbacks"]] == ["Rahman", "Karim"]


@pytest.mark.parametrize("failure", [
    FakeResponse(409), FakeResponse(500), FakeResponse(201, {"data": None}), requests.ConnectionError("Core ERP is down"),
])
def test_no_call_back_is_promised_when_the_office_did_not_get_it(core_erp, failure):
    core_erp["callback"] = failure
    data, (reply,) = simulate("Connect me to Dr. Rahman.", **PHONE)
    assert "could not leave a call-back request" in reply and "contact the institution's office" in reply
    assert "call you back" not in reply and "CBK" not in reply
    assert (data["transfer_status"], data["callbacks"]) == ("NOT_AVAILABLE", [])


def test_call_back_is_asked_for_again_after_a_failure(core_erp):
    good, core_erp["callback"] = core_erp["callback"], FakeResponse(500)
    session = session_manager.create_session("test-voice", "01711000001", "TWILIO")
    session_manager.process_caller_utterance(session.id, "Connect me to Dr. Rahman.")
    core_erp["callback"] = good
    _, reply = session_manager.process_caller_utterance(session.id, "Connect me to Dr. Rahman.")
    assert "CBK-202612-000009" in reply


@pytest.mark.parametrize("phone", [None, "", "anonymous"])
def test_no_call_back_without_a_number(core_erp, phone):
    _, (reply,) = simulate("Connect me to Dr. Rahman.", **({} if phone is None else {"caller_phone": phone}))
    assert core_erp["callbacks"] == []
    assert "could not leave a call-back request" in reply


def test_no_reply_offers_to_connect_the_caller(core_erp):
    _, replies = simulate("Hello", "I have a question.", "Connect me to Dr. Rahman.", "Thank you.")
    assert "connect you with Rahman" in replies[2]
    for reply in (replies[0], replies[1], replies[3]):
        assert "connect" not in reply and "speak with" not in reply and "Rahman" not in reply


def test_simulate_call_grade_dispute():
    """Simulates a grade dispute call with Bangla keywords."""
    payload = {
        "institution_id": "inst-001",
        "caller_phone": "+8801555666777",
        "caller_name": "Guardian Rina",
        "channel": "PHONE_SIP",
        "messages": [
            "My daughter's exam marks are wrong. Please check the midterm result."
        ]
    }
    res = client.post("/api/v1/voice/simulate/call", json=payload)
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["objection_detected"] is True
    assert data["objection_category"] == "GRADE_DISPUTE"


def test_call_history_returns_sessions():
    res = client.get("/api/v1/voice/calls/history?institution_id=inst-001")
    assert res.status_code == 200
    data = res.json()
    assert data["success"] is True
    assert len(data["data"]) >= 1  # At least sessions from above tests

