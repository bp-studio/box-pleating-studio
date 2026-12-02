import { describe, it, expect, rs } from "@rstest/core";

import { LayoutController } from "core/controller/layoutController";
import { id2, id3, id4, id5, parseTree } from "@utils/tree";
import { UpdateResult } from "core/service/updateResult";
import { State, fullReset } from "core/service/state";
import { complete, generateFromFlaps } from "./util";
import { DesignController } from "core/controller/designController";
import { getJSON } from "@utils/sample";
import { Migration } from "client/patches";
import { PositioningContext } from "core/design/layout/pattern/positioners/positioningContext";

import type { JEdge, JFlap } from "shared/json";

describe("Searching", () => {

	it("Loads saved patterns", async () => {
		fullReset();
		const sample = await getJSON("v04.session.sample.json");
		const data = Migration.$process(sample);
		DesignController.init(data.design);
		complete();
		const stretch = State.$stretches.get("12,27")!;
		const device = stretch.$repo.$pattern!.$devices[0];
		expect(device.$offset).to.equal(4);
	});

	/** Added v0.7.17 */
	it("Recognizes the saved pattern when searching", () => {
		parseTree("(0,1,7),(0,2,4)", "(1,0,0,0,0),(2,8,9,0,0)");
		complete();
		const count = State.$stretches.get("1,2")!.$repo.$configuration!.$length;
		expect(count).to.equal(2);

		// Save the stretch as in a project file, that is, without the repo
		const { id, configuration, pattern } = State.$stretches.get("1,2")!.toJSON();
		const project = Migration.$getSample();
		project.design.tree.edges = [
			{ n1: 0, n2: 1, length: 7 },
			{ n1: 0, n2: 2, length: 4 },
		] as JEdge[];
		project.design.layout.flaps = [
			{ id: 1, x: 0, y: 0, width: 0, height: 0 },
			{ id: 2, x: 8, y: 9, width: 0, height: 0 },
		] as JFlap[];
		project.design.layout.stretches = [{ id, configuration, pattern }];

		// The saved pattern should be recognized among the searched ones,
		// instead of being counted twice
		fullReset();
		DesignController.init(project.design);
		complete();
		const repo = State.$stretches.get("1,2")!.$repo;
		expect(repo.$configurations.length).to.equal(1);
		expect(repo.$configuration!.$length).to.equal(count);
	});

	/** Added v0.7.17 */
	it("Serializes patterns without caches", () => {
		parseTree("(0,1,7),(0,2,4)", "(1,0,0,0,0),(2,8,9,0,0)");
		complete();

		// Make sure that the devices are rendered,
		// so that the caches are filled
		UpdateResult.$flush();

		const json = JSON.stringify(State.$stretches.get("1,2")!.toJSON());
		expect(json).to.not.match(/"[$_]\w*":/);
	});

	/** Added v0.8.0 */
	it("Recovers the entire repo from session", () => {
		parseTree("(0,1,7),(0,2,4)", "(1,0,0,0,0),(2,8,9,0,0)");
		complete();
		LayoutController.completeStretch("1,2");
		LayoutController.switchPattern("1,2", 1);

		// Save the stretch as in a session, that is, with the entire repo
		const json = State.$stretches.get("1,2")!.toJSON();
		expect(json.repo).to.not.be.undefined;
		const project = Migration.$getSample();
		project.design.tree.edges = [
			{ n1: 0, n2: 1, length: 7 },
			{ n1: 0, n2: 2, length: 4 },
		] as JEdge[];
		project.design.layout.flaps = [
			{ id: 1, x: 0, y: 0, width: 0, height: 0 },
			{ id: 2, x: 8, y: 9, width: 0, height: 0 },
		] as JFlap[];
		project.design.layout.stretches = [json];

		fullReset();
		DesignController.init(project.design);
		complete();
		const repo = State.$stretches.get("1,2")!.$repo;
		expect(repo.$configurations.length).to.equal(1);
		const config = repo.$configuration!;
		expect(config.$length).to.equal(2);
		// Only the recovered repo remembers the chosen pattern;
		// recovering from the single saved pattern would put it
		// at index 0 instead.
		expect(config.$index).to.equal(1);
	});

	/**
	 * The rule: the notification is shown if and only if there is a stretch
	 * without pattern such that the flaps involved do not form any invalid
	 * junctions among themselves.
	 */
	describe("Pattern-not-found notification", () => {

		it("Signifies when no pattern is found", () => {
			parseTree("(2,0,10),(2,1,2),(2,3,2)", "(0,0,0,0,0),(1,11,5,0,0),(3,7,10,0,0)");
			const stretch = State.$stretches.get("0,1,3")!;
			expect(stretch.$repo.$isValid).to.be.true;
			expect(stretch.$repo.$pattern).to.equal(null);
			expect(UpdateResult.$flush().patternNotFound).to.be.true;
		});

		/** Added v0.8.0 */
		it("Signifies when the repo is skipped by the validity checks", () => {
			// The layout is legal, but the repo fails the delta point check,
			// so the searching is skipped altogether (see threeFlap.spec).
			parseTree("(0,2,12),(0,1,2),(0,3,9)", "(1,10,5,0,0),(2,19,16,0,0),(3,0,0,0,0)");
			const stretch = State.$stretches.get("1,2,3")!;
			expect(stretch.$repo.$isValid).to.be.false;
			expect(stretch.$repo.$pattern).to.equal(null);
			expect(UpdateResult.$flush().patternNotFound).to.be.true;
		});

		/** Added v0.8.0 */
		it("Does not signify if the flaps involved form invalid junctions", () => {
			// Flaps 2 and 3 are way too close, which is already signified by
			// the invalid junction.
			generateFromFlaps([
				{ id: 1, x: 139, y: 0, radius: 80 },
				{ id: 2, x: 73, y: 124, radius: 60 },
				{ id: 3, x: 84, y: 125, radius: 56 },
			]);
			const stretch = State.$stretches.get("1,2,3")!;
			expect(stretch.$repo.$pattern).to.equal(null);
			expect(State.$junctions.get(id2, id3)!.$valid).to.be.false;
			expect(UpdateResult.$flush().patternNotFound).to.be.false;
		});

		/** Added v0.8.0 */
		it("Ignores invalid junctions among other flaps", () => {
			// Same as the first case, plus flaps 4 and 5 forming an invalid
			// junction far away.
			parseTree(
				"(2,0,10),(2,1,2),(2,3,2),(2,4,1),(2,5,1)",
				"(0,0,0,0,0),(1,11,5,0,0),(3,7,10,0,0),(4,40,40,0,0),(5,40,41,0,0)"
			);
			expect(State.$stretches.get("0,1,3")!.$repo.$pattern).to.equal(null);
			expect(State.$junctions.get(id4, id5)!.$valid).to.be.false;
			expect(UpdateResult.$flush().patternNotFound).to.be.true;
		});

		it("Does not signify when all stretches have patterns", () => {
			parseTree(
				"(0,1,7),(0,2,4),(0,3,1),(0,4,1)",
				"(1,0,0,0,0),(2,8,9,0,0),(3,40,40,0,0),(4,40,41,0,0)"
			);
			expect(State.$stretches.get("1,2")!.$repo.$pattern).to.not.equal(null);
			expect(State.$junctions.get(id3, id4)!.$valid).to.be.false;
			expect(UpdateResult.$flush().patternNotFound).to.be.false;
		});

	});

	/** Added v0.8.2 */
	it("Skips the combinations of devices exceeding the spans of junctions", () => {
		// The bridge between flaps 23 and 148 is relayed onto the gadgets of
		// flaps 23,65 and 75,148 at both ends, and the gadget of 88,148 is in
		// turn relayed onto it, making 4 partitions with up to 12*6*10*14
		// combinations of devices in each configuration, none of which fits.
		// Checking each of them would take seconds.
		const spy = rs.spyOn(PositioningContext.prototype, "$checkJunctions");
		try {
			parseTree(
				"(23,40,21),(38,40,2),(38,41,2),(38,65,4),(40,88,4),(41,75,4),(41,148,54)",
				"(23,29,17,0,2),(65,52,37,0,4),(75,66,17,4,0),(88,54,25,0,2),(148,104,65,12,0)"
			);
			const repo = State.$stretches.get("23,65,75,88,148")!.$repo;
			expect(repo.$isValid).to.be.true;
			expect(repo.$pattern).to.equal(null);
			expect(spy.mock.calls.length).to.be.lessThan(100);
		} finally {
			spy.mockRestore();
		}
	});

	/**
	 * Two junctions among four distinct flaps that cross each other would
	 * make the ridges cross, even if the devices themselves do not overlap.
	 */
	describe("Rejects stretches with crossing junctions", () => {

		it("Skips the searching altogether", () => {
			// Flaps 1,2,3 and 4,5,6 form two fans at flaps 2 and 6, bridged by
			// the junction 2,6, and the junction 1,6 crosses 2,4 and 2,5.
			// Searching through the thousands of combinations of devices in
			// each configuration would take seconds.
			const spy = rs.spyOn(PositioningContext.prototype, "$checkJunctions");
			try {
				parseTree(
					"(0,1,4),(7,2,4),(0,7,2),(7,3,6),(8,4,4),(0,8,34),(9,5,4),(8,9,2),(9,6,6)",
					"(1,0,33,2,0),(2,2,43,2,0),(3,4,53,2,0),(4,25,0,0,2),(5,35,2,0,2),(6,45,4,2,0)"
				);
				const repo = State.$stretches.get("1,2,3,4,5,6")!.$repo;
				expect(repo.$isValid).to.be.false;
				expect(repo.$pattern).to.equal(null);
				expect(spy).not.toHaveBeenCalled();
			} finally {
				spy.mockRestore();
			}
		});

		it("Rejects even if the devices could avoid each other", () => {
			// The junction 3,5 crosses 1,6 and 2,6. The device of 3,5 could
			// pass through the gap between the device of 1,6 (relayed onto
			// that of 2,6) and that of 2,6 (offset away from flap 2), but the
			// ridges would still cross.
			parseTree(
				"(0,1,5),(7,2,3),(0,7,3),(7,3,2),(8,4,5),(0,8,31),(9,5,1),(8,9,3),(9,6,3)",
				"(1,0,32,0,0),(2,1,39,1,0),(3,4,46,0,0),(4,21,4,0,0),(5,26,7,0,1),(6,41,10,0,0)"
			);
			const repo = State.$stretches.get("1,2,3,5,6")!.$repo;
			expect(repo.$isValid).to.be.false;
			expect(repo.$pattern).to.equal(null);
		});

		it("Rejects whenever the segments between the tips cross", () => {
			// The segments of 2,6 and 3,4 cross, even though flap 6 is not to
			// the upper-right of flap 4 (in the transformed coordinates). The
			// devices could avoid each other, but the diagonal ridge of 2,6
			// leading to its device would cross the device of 3,4.
			parseTree(
				"(0,1,3),(7,2,6),(0,7,3),(7,3,7),(8,4,4),(0,8,32),(9,5,5),(8,9,4),(9,6,4)",
				"(1,3,29,1,0),(2,6,39,0,0),(3,11,47,2,0),(4,27,2,0,0),(5,36,5,0,0),(6,51,0,0,0)"
			);
			const repo = State.$stretches.get("2,3,4,6")!.$repo;
			expect(repo.$isValid).to.be.false;
			expect(repo.$pattern).to.equal(null);
		});

	});

	it("Caches repo during dragging", () => {
		parseTree("(0,1,7),(0,2,4)", "(1,0,0,0,0),(2,0,0,0,0)");

		// Drag into stretch
		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 9, width: 0, height: 0 }],
			edges: [], dragging: true, stretches: [],
		});
		LayoutController.completeStretch("1,2");

		const stretch = State.$stretches.get("1,2")!;
		expect(stretch.$isActive).to.be.true;
		const repo = stretch.$repo;
		expect(repo.$configurations.length).to.equal(1);
		const config = repo.$configuration!;
		expect(config.$length).to.equal(2);
		expect(config.$index).to.equal(0);

		const prototype = UpdateResult.$flush().add.stretches["1,2"];

		LayoutController.switchPattern("1,2", 1);
		expect(config.$index).to.equal(1);

		// Drag out of stretch
		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 10, width: 0, height: 0 }],
			edges: [], dragging: true, stretches: [],
		});
		expect(stretch.$repo).to.not.equal(repo);

		// Drag back into stretch again
		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 9, width: 0, height: 0 }],
			edges: [], dragging: true, stretches: [],
		});
		LayoutController.dragEnd();
		expect(stretch.$isActive).to.be.true;
		expect(stretch.$repo).to.equal(repo);
		expect(config.$index).to.equal(1);

		DesignController.update({
			flaps: [{ id: id2, x: 11, y: 9, width: 0, height: 0 }],
			edges: [], dragging: true, stretches: [],
		});
		expect(stretch.$isActive).to.be.false;

		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 9, width: 0, height: 0 }],
			edges: [], dragging: true, stretches: [],
		});
		LayoutController.dragEnd();
		expect(stretch.$isActive).to.be.true;

		// Not cached if not dragging
		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 10, width: 0, height: 0 }],
			edges: [], dragging: false, stretches: [],
		});
		DesignController.update({
			flaps: [{ id: id2, x: 8, y: 9, width: 0, height: 0 }],
			edges: [], dragging: false, stretches: [prototype],
		});
		expect(stretch.$repo).to.not.equal(repo);
		expect(stretch.$repo.$configuration!.$index).to.equal(0);
	});

});
