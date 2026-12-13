"""A stand-in YouTube search page with two videos and one ad, plus stand-in YouTube and Gemini APIs.

GOOD123 has full details, a transcript and creator chapters. NOCAP99 has no captions, so Skim must
fall back to its title and description. ADVIDEO is labelled "Sponsored" and must be skipped.
"""
import json

hits = []; gem = []; PROMPTS = []; watch_hits = []; GEM_STATUS = [200]


def reset():
    for log in (hits, gem, PROMPTS, watch_hits):
        log.clear()
    GEM_STATUS[0] = 200

RESULTS_HTML="""<!DOCTYPE html><html><body style="background:#0f0f0f;color:#fff;font-family:Arial">
<div id="contents" style="padding:20px">
<ytd-video-renderer style="display:flex;gap:12px;margin:20px 0;width:700px">
 <a href="/watch?v=GOOD123" style="display:block;width:240px;height:135px;background:#555"></a>
 <a id="video-title" href="/watch?v=GOOD123" style="color:#fff">Time management for college students</a>
</ytd-video-renderer>
<ytd-video-renderer style="display:flex;gap:12px;margin:20px 0;width:700px">
 <a href="/watch?v=NOCAP99" style="display:block;width:240px;height:135px;background:#555"></a>
 <a id="video-title" href="/watch?v=NOCAP99" style="color:#fff">You WON'T believe this hack</a>
</ytd-video-renderer>
<ytd-video-renderer style="display:flex;gap:12px;margin:20px 0;width:700px">
 <a href="/watch?v=ADVIDEO" style="display:block;width:240px;height:135px;background:#a33"></a>
 <a id="video-title" href="/watch?v=ADVIDEO" style="color:#fff">Total SaaS Protection</a><span>Sponsored</span>
</ytd-video-renderer>
<div id="empty" style="height:300px"></div><script>setInterval(()=>{const d=document.getElementById("empty");d.textContent=Date.now();},100);</script>
</div></body></html>"""

def watch_html(vid, captions):
    pr={"videoDetails":{"title":f"Video {vid}","author":"Chan","lengthSeconds":"665","shortDescription":"A desc with }; tricky chars"}}
    if captions:
        pr["captions"]={"playerCaptionsTracklistRenderer":{"captionTracks":[{"languageCode":"en","baseUrl":f"https://www.youtube.com/api/timedtext?v={vid}&lang=en"}]}}
    idata={"engagementPanels":[{"x":{"continuationEndpoint":{"getTranscriptEndpoint":{"params":"PARAMS_"+vid}}}}]} if captions else {}
    return ('<html><script>ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261201.01.00"});</script>'
            f"<script>var ytInitialPlayerResponse = {json.dumps(pr)};var meta = 1;</script>"
            f"<script>var ytInitialData = {json.dumps(idata)};</script></html>")

TIMEDTEXT=json.dumps({"events":[{"segs":[{"utf8":"Block your classes first. "},{"utf8":"Then plan study sessions. "*600}]}]})


def route(r):
    u=r.request.url
    if "generativelanguage" in u and GEM_STATUS[0]==429:
        gem.append("429"); return r.fulfill(status=429, body="{}", content_type="application/json")
    if "generativelanguage" in u:
        body=json.loads(r.request.post_data); PROMPTS.append(body["contents"][0]["parts"][0]["text"]); gem.append((u.split("/models/")[1], len(body["contents"][0]["parts"][0]["text"]), "responseJsonSchema" in body["generationConfig"]))
        ans={"verdict":"Clear weekly system","summary":"Explains planning.","promotion":"sponsor_segment","promo_note":"Sponsor read for a VPN","reason":"Gives a concrete weekly system that directly answers the search.","title_overpromises":"no","filler":"little","depth":"thorough","concrete_takeaways":4,"topic_match":"exact","answers_search_directly":True}
        return r.fulfill(body=json.dumps({"candidates":[{"content":{"parts":[{"text":json.dumps(ans)}]}}]}), content_type="application/json")
    if u.rstrip("/").endswith("youtube.com"): return r.fulfill(body=RESULTS_HTML, content_type="text/html")  # home page
    if "/results" in u: return r.fulfill(body=RESULTS_HTML, content_type="text/html")
    if "/watch?v=" in u: watch_hits.append(u.split("v=")[1])
    if "/watch?v=GOOD123" in u: return r.fulfill(body=watch_html("GOOD123",True), content_type="text/html")
    if "/watch?v=NOCAP99" in u: return r.fulfill(body=watch_html("NOCAP99",False), content_type="text/html")
    if "timedtext" in u and "fmt=json3" in u: return r.fulfill(body="", content_type="application/json")
    if "/youtubei/v1/player" in u:
        vid=json.loads(r.request.post_data)["videoId"]
        if vid=="GOOD123":
            return r.fulfill(body=json.dumps({"videoDetails":{"title":"Time management for college students","author":"Study Smarter","lengthSeconds":"665","shortDescription":"time management tips\n\n0:00 Intro\n0:52 The weekly plan\n4:10 Time blocking"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"languageCode":"en","kind":"asr","baseUrl":"https://www.youtube.com/api/timedtext?v=GOOD123&kind=asr&fmt=srv3"}]}}}), content_type="application/json")
        return r.fulfill(body="{}", content_type="application/json")
    if "timedtext" in u and "fmt=json3" not in u:
        hits.append(("xml", u))
        return r.fulfill(body='<?xml version="1.0"?><transcript>'+''.join('<text start="0" dur="1">Don&amp;#39;t cram. Space your study sessions.</text>' for _ in range(300))+'</transcript>', content_type="text/xml")
    if "get_transcript" in u:
        body=json.loads(r.request.post_data); hits.append((body["params"], r.request.headers.get("x-youtube-client-version")))
        segs=[{"transcriptSegmentRenderer":{"snippet":{"runs":[{"text":t}]}}} for t in ["Block your classes first."]+["Then plan study sessions."]*500]
        return r.fulfill(body=json.dumps({"actions":[{"updateEngagementPanelAction":{"content":{"transcriptRenderer":{"body":{"initialSegments":segs}}}}}]}), content_type="application/json")
    return r.fulfill(status=404, body="")
