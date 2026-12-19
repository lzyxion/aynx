//! 줄을 고른 뒤에만 참조를 등록한다.
use super::*;
use std::collections::BTreeSet;

const MAX: usize = 16_000;

pub(in crate::web_tile) fn too_long(lines: &[Line]) -> bool {
    lines.iter().map(|l| l.text.chars().count()+l.depth.min(8)+1).sum::<usize>() > MAX
}

/// 스냅숏의 좌표와 스크롤은 배율(`dpr`)을 곱한 값이다. 줄에는 CSS px 로 적는다.
pub(in crate::web_tile) fn layout(lines: &mut [Line], snapshot: &Value, dpr: f64) {
    let mut offsets = HashMap::new();
    let mut positions = HashMap::new();
    // 문서 순서와 소유 노드의 위치를 따로 잇는다. contentDocumentIndex 는 희소 배열이다.
    for (i,doc) in snapshot["documents"].as_array().into_iter().flatten().enumerate() {
        let nodes = &doc["nodes"];
        let owners = &nodes["contentDocumentIndex"];
        for (k,v) in owners["index"].as_array().into_iter().flatten().enumerate() {
            if let (Some(child),Some(node)) = (owners["value"][k].as_u64(),v.as_u64()) {
                if let Some(id) = nodes["backendNodeId"][node as usize].as_i64() {
                    offsets.insert(child as usize,id as i32);
                }
            }
        }
        let layout = &doc["layout"];
        let scroll = doc["scrollOffsetY"].as_f64().unwrap_or_default();
        for (k,v) in layout["nodeIndex"].as_array().into_iter().flatten().enumerate() {
            let Some(node) = v.as_u64() else { continue };
            if let (Some(id),Some(y)) = (nodes["backendNodeId"][node as usize].as_i64(),layout["bounds"][k][1].as_f64()) {
                positions.entry(id as i32).or_insert((i,y-scroll));
            }
        }
    }
    let mut last = 0.0;
    for line in lines {
        if let Some(&(mut doc,mut y)) = line.id.and_then(|id| positions.get(&id)) {
            for _ in 0..4 {
                let Some(&(parent,top)) = offsets.get(&doc).and_then(|id| positions.get(id)) else { break };
                y += top;
                doc = parent;
            }
            last = y;
        }
        line.y = last / dpr;
    }
}

fn register(line: &Line, refs: &mut HashSet<i32>) {
    if let Some(id) = line.reference { refs.insert(id); }
}

fn side(top: f64, bottom: f64, height: f64) -> String {
    if bottom < 0.0 {
        format!("{:.1} screens above", -top.min(bottom)/height)
    } else if top > height || bottom > height {
        format!("{:.1} screens below", top.max(bottom)/height-1.0)
    } else { String::new() }
}

fn gap(lines: &[Line], start: usize, end: usize, height: f64) -> String {
    if start >= end { return String::new(); }
    let side = side(lines[start].y,lines[end-1].y,height);
    format!("… {} lines{}{side}\n", end-start, if side.is_empty() { "" } else { ", " })
}

pub(in crate::web_tile) fn structure(lines: &[Line], height: f64, refs: &mut HashSet<i32>) -> String {
    if !too_long(lines) {
        return lines.iter().map(|l| { register(l,refs); l.print() }).collect();
    }
    let h = height.max(1.0);
    let mut order: Vec<_> = (0..lines.len()).collect();
    let distance = |i: usize| (-lines[i].y).max(lines[i].y-h).max(0.0);
    order.sort_by(|&a,&b| distance(a).total_cmp(&distance(b)));
    let mut picked = BTreeSet::new();
    let size = |a,b| gap(lines,a,b,h).chars().count();
    let mut used = size(0,lines.len());
    let mut clipped = None;
    let mut far = HashSet::new();
    // 역순으로 가까운 자식의 순위를 조상에 물려 깊은 트리도 한 번씩만 본다.
    let mut rank = vec![0; lines.len()];
    for (r,&i) in order.iter().enumerate() { rank[i] = r; }
    let mut inherited = rank.clone();
    let mut outline: Vec<_> = lines.iter().map(|l| l.heading).collect();
    for i in (0..lines.len()).rev() {
        if let Some(p) = lines[i].parent {
            inherited[p] = inherited[p].min(inherited[i]);
            if outline[i] { outline[p] = true; }
        }
        if lines[i].reference.is_some() || !lines[i].path.is_empty() {
            rank[i] = inherited[i];
        } else {
            outline[i] = lines[i].heading;
        }
    }
    order.sort_unstable_by_key(|&i| (rank[i],i));
    // 한 줄을 더할 때 바뀌는 생략 안내는 양옆뿐이다.
    for (i,limit) in order.into_iter().map(|i| (i,MAX*85/100))
        .chain((0..lines.len()).filter(|&i| outline[i]).map(|i| (i,MAX))) {
        if picked.contains(&i) { continue; }
        let start = picked.range(..i).next_back().map_or(0, |v| v+1);
        let end = picked.range(i..).next().copied().unwrap_or(lines.len());
        let base = used - size(start,end) + size(start,i) + size(i+1,end);
        let len = lines[i].text.chars().count()+lines[i].depth.min(8)+1;
        if len > MAX && clipped.is_none() && base+64 < limit {
            let room = if lines.len()==1 { MAX } else { limit-base };
            let suffix = if i+1 < lines.len() { "\n[truncated]\n" } else { "\n[truncated]" };
            let mut text: String = lines[i].print().chars().take(room-suffix.len()).collect();
            text.push_str(suffix);
            clipped = Some((i,text));
            picked.insert(i);
            used = base+room;
            continue;
        }
        if base+len <= limit || len > MAX*85/100 && base+len <= MAX {
            picked.insert(i);
            used = base+len;
            if limit == MAX && lines[i].heading { far.insert(i); }
        }
    }
    let mut out = String::new();
    let mut start = 0;
    for i in picked {
        // 차례로 고른 먼 머리글은 생략 안내 대신 거리를 뒤에 붙인다. 안내보다 짧아 한도를 넘지 않는다.
        if far.contains(&i) && start < i {
            out.push_str(&format!("{} ({})\n",lines[i].print().trim_end(),side(lines[i].y,lines[i].y,h)));
            register(&lines[i],refs);
            start = i+1;
            continue;
        }
        out.push_str(&gap(lines,start,i,h));
        if let Some((_,text)) = clipped.as_ref().filter(|(j,_)| *j==i) {
            out.push_str(text);
        } else {
            out.push_str(&lines[i].print());
        }
        register(&lines[i],refs);
        start = i+1;
    }
    out.push_str(&gap(lines,start,lines.len(),h));
    out
}

fn path(lines: &[Line], index: usize, seen: &mut HashSet<usize>) -> String {
    let mut parts = Vec::new();
    let mut parent = lines[index].parent;
    while let Some(p) = parent {
        if !seen.insert(p) { break; }
        if !lines[p].path.is_empty() { parts.push(lines[p].path.as_str()); }
        parent = lines[p].parent;
    }
    parts.reverse();
    if parts.is_empty() { String::new() } else { format!("{} >\n",parts.join(" > ")) }
}

pub(in crate::web_tile) fn find(lines: &[Line], query: &str, refs: &mut HashSet<i32>) -> String {
    let query = compact(query).to_lowercase();
    let hits: Vec<_> = lines.iter().enumerate().filter_map(|(i,l)|
        l.searchable.as_deref().unwrap_or(&l.text).split('\n')
            .any(|s| compact(s).to_lowercase().contains(&query)).then_some(i)).collect();
    if hits.is_empty() { return "No matches.".into(); }
    let mut out = String::new();
    let mut end = 0;
    let mut count = 0;
    let mut used = 0;
    let stop = hits.get(30).copied().unwrap_or(lines.len());
    for &i in hits.iter().take(30) {
        let start = i.saturating_sub(1);
        let mut group = if start > end || count == 0 { path(lines,i,&mut HashSet::new()) } else { String::new() };
        let range = start.max(end)..(i+2).min(stop);
        for line in &lines[range.clone()] { group.push_str(&line.print()); }
        let len = group.chars().count();
        let reserve = if count+1 < hits.len() { 32 } else { 0 };
        if used+len+reserve > MAX {
            // 긴 문맥 때문에 이미 찍은 일치 줄을 다시 세거나 첫 결과까지 잃지 않는다.
            if i < end {
                count += 1;
            } else if count == 0 {
                let line = lines[i].print();
                if line.chars().count()+reserve <= MAX {
                    out.push_str(&line);
                } else if line.chars().count() > MAX {
                    out.extend(line.chars().take(MAX-reserve-13));
                    out.push_str("\n[truncated]\n");
                }
                if !out.is_empty() {
                    register(&lines[i],refs);
                    count += 1;
                }
            }
            break;
        }
        used += len;
        out.push_str(&group);
        for line in &lines[range.clone()] { register(line,refs); }
        end = range.end;
        count += 1;
    }
    if count < hits.len() { out.push_str(&format!("… {} more matches",hits.len()-count)); }
    out
}

const FOCUSED: &str = " [focused]";

fn missing(source: &[Line], other: &[Line]) -> Vec<usize> {
    let key = |l: &Line| l.text.replace(FOCUSED,"");
    let mut counts = HashMap::new();
    for line in other { *counts.entry(key(line)).or_insert(0usize) += 1; }
    source.iter().enumerate().filter_map(|(i,l)| {
        if let Some(n) = counts.get_mut(&key(l)).filter(|n| **n > 0) {
            *n -= 1;
            None
        } else { Some(i) }
    }).collect()
}

pub(in crate::web_tile) fn changes(before: &[Line], after: &[Line], refs: &mut HashSet<i32>) -> Option<String> {
    let added = missing(after,before);
    let removed = missing(before,after);
    if added.len().max(removed.len()) * 2 > before.len().max(after.len()) { return None; }
    // 누르기만 해도 포커스는 옮겨 간다. 바뀐 줄로 세지 않고 어디인지만 따로 알린다.
    let focus = |l: &[Line]| l.iter().rposition(|l| l.reference.is_some() && l.text.contains(FOCUSED));
    let moved = focus(after).filter(|&i| !added.contains(&i) && focus(before).map(|j| before[j].reference) != Some(after[i].reference));
    let mut out = String::new();
    if added.is_empty() && removed.is_empty() { out.push_str("No visible change."); }
    if let Some(i) = moved {
        if !out.is_empty() { out.push(' '); }
        out.push_str(&format!("Focus: {}\n",after[i].text.replace(FOCUSED,"")));
    }
    let mut seen = HashSet::new();
    for &i in &added {
        out.push_str(&path(after,i,&mut seen));
        seen.insert(i);
        out.push_str(&format!("+ {}\n",after[i].text));
    }
    for &i in removed.iter().take(10) { out.push_str(&format!("- {}\n",before[i].text)); }
    if removed.len() > 10 { out.push_str(&format!("… {} removed",removed.len()-10)); }
    if out.chars().count() > 8000 { return None; }
    for i in added.into_iter().chain(moved) { register(&after[i],refs); }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(text: &str) -> Line { Line { text:text.into(), ..Line::default() } }

    #[test]
    fn near_lines_headings_and_gaps() {
        let mut lines: Vec<_> = (0..2000).map(|i| Line {
            text:format!("line {i:04} {}", "가".repeat(30)),
            y:(i as f64-1000.0)*20.0, reference:Some(i), ..Line::default()
        }).collect();
        lines[100].heading = true;
        lines[1900].heading = true;
        lines[1000].parent = Some(1);
        let mut refs = HashSet::new();
        let out = structure(&lines,800.0,&mut refs);
        assert!(out.chars().count() <= MAX);
        assert!(out.contains("screens above") && out.contains("screens below"));
        assert!(!out.contains("[truncated]"));
        for i in [1,100,1000,1040,1900] { assert!(refs.contains(&i)); }
        assert!(!refs.contains(&200));
        assert!(out.find("line 0100").unwrap() < out.find("line 1000").unwrap());
        assert_eq!(gap(&lines,1080,1133,800.0),"… 53 lines, 2.3 screens below\n");
    }

    #[test]
    fn frame_layout_uses_both_scroll_offsets() {
        let mut rows = vec![Line { id:Some(33), ..row("first") },row("second")];
        layout(&mut rows,&json!({"documents":[
            {"nodes":{"backendNodeId":[20],"contentDocumentIndex":{"index":[0],"value":[1]}},
             "layout":{"nodeIndex":[0],"bounds":[[0,300,200,200]]},"scrollOffsetY":100},
            {"nodes":{"backendNodeId":[33]},"layout":{"nodeIndex":[0],"bounds":[[0,70,30,30]]},"scrollOffsetY":50}
        ]}),2.0);
        assert_eq!((rows[0].y,rows[1].y),(110.0,110.0));
    }

    #[test]
    fn find_limits_and_context() {
        let lines: Vec<_> = (0..42).flat_map(|_| [row("before"),row("hit"),row("after"),row("skip")]).collect();
        let result = find(&lines,"HIT",&mut HashSet::new());
        assert_eq!(result.matches("before\nhit\nafter\n").count(),30);
        assert!(result.ends_with("… 12 more matches"));
        assert!(!result.contains("skip"));
        let all: Vec<_> = (0..42).map(|_| row("hit")).collect();
        let result = find(&all,"hit",&mut HashSet::new());
        assert_eq!(result.matches("hit").count(),30);
        assert!(result.ends_with("… 12 more matches"));
    }

    #[test]
    fn compare_counts_and_context() {
        let parent = || Line { path:"region Cart".into(), ..row("region Cart") };
        let old = [parent(),row("a"),row("a"),row("b")];
        let new = [parent(),row("a"),Line { parent:Some(0), ..row("c") },Line { parent:Some(0), ..row("d") }];
        let mut refs = HashSet::new();
        assert_eq!(changes(&old,&new,&mut refs).unwrap(),"region Cart >\n+ c\n+ d\n- a\n- b\n");
        assert!(changes(&old,&[row("x"),row("a")],&mut refs).is_none());
        assert_eq!(changes(&old,&[row("a"),row("b"),parent(),row("a")],&mut refs).unwrap(),"No visible change.");
        let button = |text: &str| Line { reference:Some(7), ..row(text) };
        assert_eq!(changes(&[button("[e7] button Go")],&[button("[e7] button Go [focused]")],&mut refs).unwrap(),
            "No visible change. Focus: [e7] button Go\n");
        assert!(refs.contains(&7));
        let many: Vec<_> = (0..80).map(|_| row("old")).collect();
        assert!(changes(&many,&many[..40],&mut refs).unwrap().ends_with("… 30 removed"));
        assert!(changes(&[row("a"),row("b")],&[row("a"),row(&"x".repeat(8001))],&mut refs).is_none());
    }
}
