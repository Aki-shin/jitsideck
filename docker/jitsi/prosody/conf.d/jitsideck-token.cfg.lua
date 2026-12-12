-- JitsiDeck: optional Prosody configuration for JWT moderation and lobby
-- Mount via volume ./jitsi/prosody/conf.d:/config/conf.d/custom:ro

Component "conference.meet.jitsi" "muc"
    modules_enabled = {
        "muc_meeting_id";
        "muc_domain_mapper";
        "polls";
        "token_verification";
        "token_moderation";
        "muc_lobby_rooms";
    }
    -- Only users with moderator=true in JWT receive room owner affiliation
    token_verification_allowlist = { "recorder.meet.jitsi" }
