# Audio never leaves the machine

Capture and transcription run locally (whisper.cpp on Apple Silicon), and no audio is ever sent to an external service. Only text (the transcript and the User Notes) may leave the machine, to produce the Summary, and only to endpoints that neither retain nor train on it (see ADR 0003). An offline mode keeps even the text local. This is what makes the app safe for work meetings and is the project's core promise, so a cloud transcription API was rejected even though it would be simpler.

Amended (ticket 28): Questions about recent Meetings also send text, the few Segments retrieved for the Question with their Meeting's title and date, to the same provider and under the same rules as Summaries (ADR 0003). Audio still never leaves the machine.
