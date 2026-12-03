"""
Hotel Room Service Tool Functions (Function Calling)
==============================================
Bilingual support: set_lang('zh') or set_lang('en') before calling tools.
"""
from typing import Optional

from langchain_core.tools import tool

_LANG = "zh"  # 'zh' or 'en'


def set_lang(lang: str):
    """Switch tool messages language. 'zh' for Chinese, 'en' for English."""
    global _LANG
    _LANG = lang


def get_lang() -> str:
    return _LANG


def _check_room(room_number: str) -> Optional[str]:
    """Validate room number. Returns error message if invalid, None if valid."""
    if not room_number or not room_number.strip():
        if _LANG == "en":
            return "Error: You called a tool without asking for the guest's room number. Please ask the guest for their room number first — do not guess."
        return "错误：你没有问客人房间号就调了工具。请先向客人追问房间号，不要猜测。"
    room = room_number.strip()
    if room.upper() == "N/A":
        if _LANG == "en":
            return "Error: Room number unknown. Please confirm the room number with the guest before calling this tool."
        return "错误：房间号未知。请先向客人确认房间号后再调用此工具。"
    if len(room) > 6:
        if _LANG == "en":
            return f"Error: Room number '{room}' looks abnormal (too long). Please confirm the correct room number with the guest."
        return f"错误：房间号 '{room}' 格式异常（过长）。请向客人确认正确的房间号。"
    if not any(c.isdigit() for c in room):
        if _LANG == "en":
            return f"Error: Room number '{room}' contains no digits and may be incorrect. Please confirm with the guest."
        return f"错误：房间号 '{room}' 不含数字，可能不正确。请向客人确认。"
    return None


def _ok(intent_id: str, request_type: str, room_number: str,
        message: str, tool_name: str, **extra) -> dict:
    """Unified success response format"""
    result = {
        "status": "success",
        "intent_id": intent_id,
        "request_type": request_type,
        "room_number": room_number,
        "message": message,
        "trace": {
            "tool": tool_name,
            "intent_id": intent_id,
            "request_type": request_type,
        },
    }
    result.update(extra)
    return result


# ============================================================
# Service Tools
# ============================================================

@tool
def request_supplies(room_number: str, item: str, quantity: int = 1,
                     request_type: str = "amenity") -> dict:
    """Deliver supplies to room (towels/water/toothbrush/slippers/etc). room_number=room, item=item name, quantity=amount(default 1).
送物品到房间。客人要毛巾/矿泉水/牙刷/拖鞋等消耗品时调用。room_number=房号, item=物品名, quantity=数量(默认1)"""
    err = _check_room(room_number)
    if err:
        return {"status": "error", "message": err}
    if _LANG == "en":
        msg = f"Delivery arranged: {quantity}x {item} to room {room_number}. Room attendant will deliver within 10 minutes."
    else:
        msg = f"已安排为房间 {room_number} 配送 {quantity}份{item}，客房服务员将在10分钟内送达。"
    return _ok(
        intent_id="SVC_ROOM_001",
        request_type=request_type,
        room_number=room_number,
        message=msg,
        tool_name="request_supplies",
        item=item,
        quantity=quantity,
    )


@tool
def request_cleaning(room_number: str, time_preference: str = "now",
                     request_type: str = "housekeeping") -> dict:
    """Schedule room cleaning. room_number=room, time_preference=cleaning time(default now).
预约打扫房间。客人要打扫/做卫生/收拾房间时调用。room_number=房号, time_preference=打扫时间(默认现在)"""
    err = _check_room(room_number)
    if err:
        return {"status": "error", "message": err}
    if _LANG == "en":
        t_str = time_preference if time_preference != "现在" else "now"
        msg = f"Housekeeping scheduled for room {room_number} at {t_str}. The cleaner will call to confirm before arriving."
    else:
        msg = f"已安排保洁部在 {time_preference} 为房间 {room_number} 进行打扫。保洁员到达前会电话确认。"
    return _ok(
        intent_id="SVC_HK_001",
        request_type=request_type,
        room_number=room_number,
        message=msg,
        tool_name="request_cleaning",
        time_preference=time_preference,
    )


@tool
def report_maintenance(room_number: str, issue: str, urgency: str = "normal",
                       request_type: str = "workorder") -> dict:
    """Report equipment issues (lights/AC/toilet/WiFi/TV/shower). room_number=room, issue=description, urgency=normal or urgent.
报修设备。灯泡/空调/马桶/WiFi/电视/淋浴等故障时调用。room_number=房号, issue=故障描述, urgency=normal或urgent"""
    if _LANG == "en":
        eta = "immediately" if urgency == "urgent" else "within 2 hours"
    else:
        eta = "马上" if urgency == "urgent" else "2小时"
    err = _check_room(room_number)
    if err:
        return {"status": "error", "message": err}
    if _LANG == "en":
        priority_text = f"Priority handling, arriving {eta}" if urgency == "urgent" else f"Arriving {eta}"
        msg = f"Logged: {issue} in room {room_number}. Maintenance team notified — {priority_text}."
    else:
        msg = f"已经记录下来了，{room_number}房间的{issue}问题，维修师傅{'优先处理，' + eta + '内到' if urgency == 'urgent' else eta + '内到'}。"
    return _ok(
        intent_id="SVC_HK_001",
        request_type=request_type,
        room_number=room_number,
        message=msg,
        tool_name="report_maintenance",
        issue=issue,
        urgency=urgency,
    )


@tool
def request_laundry(room_number: str, items: str, pickup_time: str = "now",
                    request_type: str = "amenity") -> dict:
    """Arrange laundry/dry cleaning/ironing. room_number=room, items=clothing description, pickup_time=pickup time(default now).
安排洗衣/干洗/熨烫。room_number=房号, items=衣物描述, pickup_time=取衣时间(默认现在)"""
    err = _check_room(room_number)
    if err:
        return {"status": "error", "message": err}
    if _LANG == "en":
        p_str = pickup_time if pickup_time != "现在" else "now"
        msg = f"Laundry service arranged for room {room_number}. Items: {items}. Attendant will pick up at {p_str}. Standard wash returned within 4 hours, dry cleaning/ironing within 6 hours."
    else:
        msg = f"已为房间 {room_number} 安排洗衣服务。待洗衣物：{items}。服务员将在{pickup_time}上门取件。普通洗衣4小时内送回，干洗/熨烫6小时内送回。"
    return _ok(
        intent_id="SVC_HK_001",
        request_type=request_type,
        room_number=room_number,
        message=msg,
        tool_name="request_laundry",
        items=items,
        pickup_time=pickup_time,
    )


@tool
def call_hotel(room_number: str = "",
               request_type: str = "hotel_call") -> dict:
    """Call front desk / transfer to staff. room_number=room(optional).
呼叫前台/转接人工。客人要叫前台/联系工作人员时调用。room_number=房号(可选)"""
    if _LANG == "en":
        loc = f"room {room_number}" if room_number else "you"
        msg = f"Transferred to front desk for {loc}. Staff will contact you shortly. For immediate service, please dial front desk (0000)."
    else:
        loc = f"房间 {room_number}" if room_number else "您"
        msg = f"已为{loc}转接前台。工作人员将尽快与您联系。如需即时服务请拨打前台电话（0000）。"
    return _ok(
        intent_id="SVC_CALL_001",
        request_type=request_type,
        room_number=room_number or "N/A",
        message=msg,
        tool_name="call_hotel",
    )


# ============================================================
# Wake-up / Alarm Tools
# ============================================================

@tool
def set_wake_up_call(room_number: str, time: str) -> dict:
    """Set wake-up alarm. room_number=room, time=wake-up time(e.g. 7:00).
设置叫醒/闹钟。room_number=房号, time=叫醒时间(如7:00)"""
    err = _check_room(room_number)
    if err:
        return {"status": "error", "message": err}
    if _LANG == "en":
        msg = f"Wake-up call set for room {room_number} at {time}. The phone will ring automatically. If unanswered, staff will follow up."
    else:
        msg = f"已为房间 {room_number} 设置唤醒服务，时间：{time}。届时电话将自动振铃，如未接听将转人工确认。"
    return _ok(
        intent_id="ALARM_001",
        request_type="alarm_set",
        room_number=room_number,
        message=msg,
        tool_name="set_wake_up_call",
        time=time,
    )


@tool
def delete_alarm(label: str, room_number: str = "", alarm_id: str = "") -> dict:
    """Delete/cancel alarm. HIGH RISK: must confirm with guest first. label=alarm name, room_number=room(optional).
删除/取消闹钟。⚠️高风险：必须先向客人确认后再调用。label=闹钟名, room_number=房号(可选)"""
    if _LANG == "en":
        target = f"'{label}'" if label else (f"ID={alarm_id}" if alarm_id else "the specified alarm")
        loc = f"room {room_number}" if room_number else "your room"
        msg = f"Cancelled alarm {target} for {loc}. Let me know if you need to set a new one."
    else:
        target = f"'{label}'" if label else (f"ID={alarm_id}" if alarm_id else "指定闹钟")
        loc = f"房间 {room_number}" if room_number else "您的房间"
        msg = f"已为{loc}取消闹钟 {target}。如需重新设置请随时告知。"
    return _ok(
        intent_id="ALARM_002",
        request_type="alarm_delete",
        room_number=room_number or "N/A",
        message=msg,
        tool_name="delete_alarm",
        label=label,
        alarm_id=alarm_id,
    )


@tool
def close_alarm(room_number: str = "", label: str = "") -> dict:
    """Dismiss a ringing alarm. HIGH RISK: must confirm with guest first. room_number=room(optional), label=alarm name(optional).
关闭正在响的闹钟。⚠️高风险：必须先向客人确认后再调用。room_number=房号(可选), label=闹钟名(可选)"""
    if _LANG == "en":
        target = f"alarm '{label}'" if label else "the alarm"
        loc = f"room {room_number}" if room_number else "your room"
        msg = f"Dismissed {target} for {loc}."
    else:
        target = f"闹钟 '{label}'" if label else "闹钟"
        loc = f"房间 {room_number}" if room_number else "您的房间"
        msg = f"已为{loc}关闭{target}。"
    return _ok(
        intent_id="ALARM_003",
        request_type="alarm_close",
        room_number=room_number or "N/A",
        message=msg,
        tool_name="close_alarm",
        label=label,
    )


# ============================================================
# Tool List
# ============================================================

ALL_TOOLS = [
    request_supplies,
    request_cleaning,
    report_maintenance,
    request_laundry,
    call_hotel,
    set_wake_up_call,
    delete_alarm,
    close_alarm,
]
