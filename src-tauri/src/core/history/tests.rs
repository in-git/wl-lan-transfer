    use super::*;
    use serde_json::json;

    fn out_file(id: &str, status: &str) -> ChatMessage {
        serde_json::from_value(json!({
            "id": id,
            "peerId": "peer",
            "peerName": "设备",
            "direction": "out",
            "kind": "file",
            "text": null,
            "fileName": id,
            "fileSize": 100,
            "filePath": "/tmp/x",
            "status": status,
            "ts": 1,
            "batchId": "batch-1",
        }))
        .unwrap()
    }

    fn history_with(messages: Vec<ChatMessage>) -> History {
        let root = std::env::temp_dir().join(format!(
            "lanlink_history_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        // 走旧单文件迁移路径，同时覆盖拆分逻辑
        std::fs::write(
            root.join("history.json"),
            serde_json::to_string(&messages).unwrap(),
        )
        .unwrap();
        History::load(root.join("history"))
    }

    #[test]
    fn cancel_marks_failed_file_canceled_but_leaves_done_untouched() {
        let history = history_with(vec![
            out_file("failed-one", "failed"),
            out_file("sending-one", "sending"),
            out_file("done-one", "done"),
        ]);
        let ids = vec![
            "failed-one".to_string(),
            "sending-one".to_string(),
            "done-one".to_string(),
        ];
        let changed = history.set_transfer_status_many(&ids, "canceled");

        let changed_ids: HashSet<_> = changed.iter().map(|m| m.id.as_str()).collect();
        // failed 必须能被取消，否则重启后仍以 failed 重新出现并被重传拉起
        assert!(changed_ids.contains("failed-one"));
        assert!(changed_ids.contains("sending-one"));
        // 已完成的文件不能被取消状态覆盖
        assert!(!changed_ids.contains("done-one"));

        assert_eq!(history.get("failed-one").unwrap().status, "canceled");
        assert_eq!(history.get("sending-one").unwrap().status, "canceled");
        assert_eq!(history.get("done-one").unwrap().status, "done");
    }

    #[test]
    fn canceled_file_is_not_a_retry_target() {
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        history.set_transfer_status_many(&["canceled-one".to_string()], "canceled");
        // 重传只筛 status == "failed"；canceled 不会被再次入队。
        let failed: Vec<_> = history
            .batch_messages("batch-1", "out")
            .into_iter()
            .filter(|message| message.status == "failed")
            .collect();
        assert!(failed.is_empty());
    }

    #[test]
    fn late_progress_does_not_revive_canceled_file() {
        // 根因回归：取消后在途分片的迟到进度回写曾把 canceled 覆盖回 sending，
        // 导致刷新后卡片以“传输中”复活，表现为无法取消。
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let stored = history
            .update_transfer("canceled-one", 99, "sending")
            .expect("消息应存在");
        assert_eq!(stored.status, "canceled");

        let message = history.get("canceled-one").unwrap();
        assert_eq!(message.status, "canceled", "已取消文件不得被迟到进度改回 sending");
        assert_eq!(message.transferred, 0, "已取消文件的进度也不得被回写");
    }

    #[test]
    fn late_upsert_does_not_revive_canceled_file() {
        // 根因回归：重启复发的真正原因是 worker 的 Paused/Failed 分支走 upsert 回写，
        // 而 upsert 此前没有终态保护，把落盘的 canceled 覆盖成 paused/failed。
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let mut revived = out_file("canceled-one", "paused");
        revived.transferred = 99;
        let stored = history.upsert(revived);
        assert_eq!(stored.status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().transferred, 0);
    }

    #[test]
    fn late_upsert_many_does_not_revive_canceled_file() {
        let history = history_with(vec![
            out_file("canceled-one", "canceled"),
            out_file("active-one", "sending"),
        ]);
        let mut revived = out_file("canceled-one", "failed");
        revived.transferred = 50;
        let mut normal = out_file("active-one", "paused");
        normal.transferred = 30;
        history.upsert_many(vec![revived, normal]);

        let canceled = history.get("canceled-one").unwrap();
        assert_eq!(canceled.status, "canceled");
        assert_eq!(canceled.transferred, 0);
        // 未取消的文件仍正常更新，守卫不误伤合法状态流转
        let active = history.get("active-one").unwrap();
        assert_eq!(active.status, "paused");
        assert_eq!(active.transferred, 30);
    }

    #[test]
    fn late_set_status_does_not_revive_canceled_file() {
        let history = history_with(vec![out_file("canceled-one", "canceled")]);
        let stored = history
            .set_status("canceled-one", "failed")
            .expect("消息应存在");
        assert_eq!(stored.status, "canceled");
        assert_eq!(history.get("canceled-one").unwrap().status, "canceled");
    }

    #[test]
    fn batch_index_tracks_status_changes_and_page_reads_reverse() {
        let history = history_with(vec![
            out_file("m1", "sending"),
            out_file("m2", "sending"),
            out_file("m3", "sending"),
        ]);
        let initial = history.batch_summaries(&["batch-1".to_string()]);
        assert_eq!(initial.len(), 1);
        assert_eq!(initial[0].total, 3);
        assert_eq!(initial[0].done, 0);
        assert_eq!(initial[0].preview_files.len(), 3);

        history.update_transfer("m1", 100, "done");
        history.update_transfer("m2", 100, "done");
        let summary = &history.batch_summaries(&["batch-1".to_string()])[0];
        assert_eq!(summary.done, 2);
        assert_eq!(summary.transferred, 200);

        // 历史分页从尾部倒序收集 limit+1 条即停
        let page = history.page("peer", None, 2);
        assert_eq!(page.messages.len(), 2);
        assert_eq!(page.messages[0].id, "m2");
        assert_eq!(page.messages[1].id, "m3");
        assert!(page.has_more);
        let older = history.page("peer", Some("m2"), 2);
        assert_eq!(older.messages.len(), 1);
        assert_eq!(older.messages[0].id, "m1");
        assert!(!older.has_more);

        // 批次分页直接走索引成员 id
        let batch_page = history.batch_page("batch-1", 1, 1);
        assert_eq!(batch_page.total, 3);
        assert_eq!(batch_page.files[0].id, "m2");
        assert!(batch_page.has_more);
    }

    #[test]
    fn batch_messages_persist_as_one_record_and_expand_back() {
        use super::storage::{load_peer_messages, write_peer_file};
        let root = std::env::temp_dir().join(format!(
            "lanlink_history_batch_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let dir = root.join("history");
        let messages = vec![out_file("a", "done"), out_file("b", "canceled")];
        assert!(write_peer_file(&dir, "peer", &messages));
        let raw = std::fs::read_to_string(dir.join("peer").join("messages.json")).unwrap();
        // 同一批次落盘为一条批次记录
        assert_eq!(raw.matches("\"recordType\":\"batch\"").count(), 1);
        let loaded = load_peer_messages(&dir);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].id, "a");
        assert_eq!(loaded[1].id, "b");
        assert_eq!(loaded[1].batch_id.as_deref(), Some("batch-1"));
        assert_eq!(loaded[0].peer_id, "peer");
    }

    #[test]
    fn bulk_batch_keeps_only_preview_40_in_memory_and_disk() {
        let root = std::env::temp_dir().join(format!(
            "lanlink_history_bulk_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let dir = root.join("history");
        let history = History::load(dir.clone());
        let mut items = Vec::with_capacity(2500);
        for index in 0..2500 {
            let mut message = out_file(&format!("f-{index}"), "sending");
            message.batch_id = Some("bulk-1".to_string());
            message.batch_total = Some(2500);
            message.batch_name = Some("big".to_string());
            items.push(message);
        }
        let stored = history.upsert_many_owned(items);
        assert_eq!(stored.len(), 2500);
        // 历史只保留前 40 条预览，其余明细不进入消息表
        assert_eq!(history.all().len(), 40);

        let summary = history
            .batch_summaries(&["bulk-1".to_string()])
            .remove(0);
        assert_eq!(summary.total, 2500);
        assert_eq!(summary.preview_files.len(), 40);

        // 非预览文件仍可更新进度与状态，汇总计数同步变化
        let updated = history.update_transfer("f-500", 100, "done").unwrap();
        assert_eq!(updated.status, "done");
        let summary = history
            .batch_summaries(&["bulk-1".to_string()])
            .remove(0);
        assert_eq!(summary.done, 1);
        assert_eq!(summary.transferred, 100);

        history.persist_now();
        let path = dir.join("peer").join("messages.json");
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"recordType\":\"bulk\""));
        assert!(!raw.contains("\"f-500\""));
        assert!(raw.len() < 100_000);

        // 重载后仅恢复摘要 + 40 条预览，未完成文件转为失败，计数仍为全量
        let reloaded = History::load(dir);
        assert_eq!(reloaded.all().len(), 40);
        let summary = reloaded
            .batch_summaries(&["bulk-1".to_string()])
            .remove(0);
        assert_eq!(summary.total, 2500);
        assert_eq!(summary.done, 1);
        assert_eq!(summary.failed, 2499);
        assert_eq!(summary.preview_files.len(), 40);
        assert!(reloaded.get("f-0").is_some());
        assert!(reloaded.get("f-500").is_none());
        let _ = std::fs::remove_dir_all(root);
    }

    fn bulk_preview_message(batch_id: &str, id: &str, total: u32, size: u64) -> ChatMessage {
        serde_json::from_value(json!({
            "id": id,
            "peerId": "peer",
            "peerName": "设备",
            "direction": "out",
            "kind": "file",
            "fileName": id,
            "fileSize": size,
            "filePath": "/tmp/x",
            "status": "pending",
            "ts": 1,
            "batchId": batch_id,
            "batchTotal": total,
        }))
        .unwrap()
    }

    #[test]
    fn bulk_streaming_scan_aggregates_groups_and_cancel() {
        let root = std::env::temp_dir().join(format!(
            "lanlink_history_stream_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let history = History::load(root.join("history"));
        history.bulk_begin("b1", "peer", "设备", "out", Some("big".into()), 3000);
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert!(summary.scanning);
        assert_eq!(summary.total, 3000);
        assert_eq!(summary.done, 0);

        history.bulk_add_scan_progress("b1", 5, 500);
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert_eq!(summary.total, 3000);
        assert_eq!(summary.total_bytes, 500);
        assert_eq!(summary.pending, 5);

        // 预览文件进入明细，同时不在小文件进度里重复计数
        let previews = vec![
            bulk_preview_message("b1", "b1-0", 3000, 100),
            bulk_preview_message("b1", "b1-1", 3000, 100),
        ];
        history.upsert_many_owned(previews);
        let ids = vec![
            "b1-0".to_string(),
            "b1-1".to_string(),
            "b1-2".to_string(),
            "b1-3".to_string(),
        ];
        history.bulk_group_started("b1", &ids);
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert_eq!(summary.total, 3000);
        assert_eq!(summary.pending, 3);
        assert_eq!(summary.total_bytes, 700);

        history.bulk_group_settled(
            "b1",
            &[
                ("b1-0".to_string(), 100),
                ("b1-1".to_string(), 100),
                ("b1-2".to_string(), 150),
                ("b1-3".to_string(), 90),
            ],
            "done",
        );
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert_eq!(summary.done, 4);
        assert_eq!(summary.pending, 3);
        assert_eq!(summary.transferred, 440);
        assert_eq!(summary.total_bytes, 700);
        assert!(summary
            .preview_files
            .iter()
            .all(|message| message.status == "done"));

        history.bulk_finish_scan("b1");
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert!(!summary.scanning);
        assert_eq!(summary.total, 7);

        let previews = history.bulk_cancel("b1");
        assert_eq!(previews.len(), 2);
        let summary = history
            .batch_summaries(&["b1".to_string()])
            .remove(0);
        assert_eq!(summary.done, 4);
        assert_eq!(summary.canceled, 3);
        assert_eq!(summary.pending, 0);
        assert!(history.is_bulk_canceled("b1"));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn bulk_receive_append_keeps_only_40_previews() {
        let root = std::env::temp_dir().join(format!(
            "lanlink_history_recv_test_{}_{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        let history = History::load(root.join("history"));
        let mut previews = Vec::new();
        for index in 0..2 {
            let mut message = bulk_preview_message("rb1", &format!("r-{index}"), 3000, 10);
            message.direction = "in".to_string();
            message.status = "done".to_string();
            message.transferred = 10;
            previews.push(message);
        }
        let fresh = history.bulk_receive_append(
            "rb1",
            "peer",
            "设备",
            Some("big".into()),
            3000,
            128,
            1280,
            previews,
        );
        assert!(fresh);
        let summary = history
            .batch_summaries(&["rb1".to_string()])
            .remove(0);
        assert_eq!(summary.total, 3000);
        assert_eq!(summary.done, 128);
        assert_eq!(summary.total_bytes, 1280);
        assert_eq!(summary.preview_files.len(), 2);

        let mut more = Vec::new();
        for index in 2..60 {
            let mut message = bulk_preview_message("rb1", &format!("r-{index}"), 3000, 10);
            message.direction = "in".to_string();
            more.push(message);
        }
        history.bulk_receive_append("rb1", "peer", "设备", None, 3000, 50, 500, more);
        let summary = history
            .batch_summaries(&["rb1".to_string()])
            .remove(0);
        assert_eq!(summary.done, 178);
        assert_eq!(summary.preview_files.len(), 40);
        assert_eq!(history.all().len(), 40);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn set_favorited_on_plain_file_does_not_deadlock() {
        // 根因回归：set_favorited 曾持有 id_index 后调用 find_position_locked，
        // 后者再次锁同一把不可重入 Mutex，收藏普通消息时同一线程自锁死。
        let history = history_with(vec![out_file("plain-one", "done")]);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let changed = history.set_favorited("plain-one", true);
            let favorited = history.get("plain-one").unwrap().favorited;
            let _ = tx.send((changed, favorited));
        });
        let (changed, favorited) = rx
            .recv_timeout(std::time::Duration::from_secs(2))
            .expect("收藏普通文件不应死锁");
        assert!(changed);
        assert!(favorited);
    }
