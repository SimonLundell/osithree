import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/Addons.js";
import { laneBoundaryColor, trafficLightColor, stylingColors } from "./constants";
import { trafficSignShape, signShape } from "./trafficSigns.js";
import { osiPoints, osiBoundaries, osiRoadMarkBoundaries, osiStationaryObjects, osiTrafficLights, osiTrafficSigns, osiMovingObjects, options } from "./scene";
import { initTree, updateTree } from "./uiUtils.js";
import { FOVHelper } from "./fovhelper";

export const movingObjectMap = new Map();
export const trafficLightMap = new Map();
export const clickableMeshes = [];
export const sceneLimits = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity
};

export let hostVehicleId = null;

export function initFromGroundTruth(gt) {
    initMetaData(gt); // Build dynamic html tree

    const lanes = gt.lane ?? [];
    const laneBoundaries = gt.laneBoundary ?? [];
    initLaneSurfaces(lanes, laneBoundaries);
    initLanes(lanes);
    initLaneBoundaries(laneBoundaries);
    initStationaryObjects(gt.stationaryObject ?? []);
    initTrafficLights(gt.trafficLight ?? []);
    initTrafficSigns(gt.trafficSign ?? []);
    initMovingObjs(gt.movingObject ?? []);
}

export function updateFromGroundTruth(gt) {
    
    const currentIds = new Set();

    (gt.movingObject ?? []).forEach(obj => {
        updateMovingObj(obj);
        currentIds.add(obj.id.value);
    });

    // Remove objects no longer present
    for (const [id, mesh] of movingObjectMap.entries()) {
        if (!currentIds.has(id)) {
            removeObj(id, mesh);
        }
    }

    (gt.trafficLight ?? []).forEach(tl => {
        updateTrafficLight(tl);
    });

    updateTree(gt);

    return true;
}

export function fmt(n, digits = 3) {
    return Number(n).toFixed(digits);
}

export function clearUtils() {
    movingObjectMap.clear();
    trafficLightMap.clear();
    clickableMeshes.length = 0;
    hostVehicleId = null;
    sceneLimits.minX = Infinity;
    sceneLimits.maxX = -Infinity;
    sceneLimits.minY = Infinity;
    sceneLimits.maxY = -Infinity;
    sceneLimits.minZ = Infinity;
}

function initMetaData(gt) {
    if (gt.hostVehicleId != null) {
        hostVehicleId = gt.hostVehicleId.value;
    }
    initTree(gt);
}

function setPosAndAngle(mesh, base, offset = 0) {
    const pos = new THREE.Vector3(base.position.x, base.position.y, base.position.z + offset);
    const yawQuat =  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), base.orientation.yaw);
    const pitchQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), base.orientation.pitch);
    const rollQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), base.orientation.roll);
    
    mesh.position.copy(pos);
    mesh.quaternion.copy(yawQuat).multiply(pitchQuat).multiply(rollQuat);
}

function setClickable(topic, obj, mesh) {
    mesh.userData.topic = topic;
    mesh.userData.osiObj = obj;
    if (obj) mesh.userData.osiId = obj.id.value;

    clickableMeshes.push(mesh);
}

function initMovingObj(obj) {
    const width = obj.base.dimension.width;
    const height = obj.base.dimension.height;
    const length = obj.base.dimension.length;
    const boxGeometry = new THREE.BoxGeometry(length, width, height);
    const color = new THREE.Color(0x1111AA);
    if (obj.colorDescription?.rgb) {
        color.setRGB(
            obj.colorDescription.rgb.red,
            obj.colorDescription.rgb.green,
            obj.colorDescription.rgb.blue
        );
    }
    const boxMaterial = new THREE.MeshStandardMaterial({
        color: color,
        wireframe: false,
        transparent: true,
        opacity: 1.0
    });
    const mesh = new THREE.Mesh(boxGeometry, boxMaterial);

    // Refpoint
    const minDim = Math.min(width, height, length);
    mesh.add(refPoint(minDim / 6));

    // Edges
    addEdges(mesh);

    // Direction indication
    const arrowLength = 0.4;
    const arrowOrigin = new THREE.Vector3(-arrowLength / 2, 0, (height / 2) + 0.2);
    const forwardArrow = buildHelperArrow(arrowOrigin, 0.3, 0.2, arrowLength, 0x00EE00)
    forwardArrow.name = "forwardArrow";
    mesh.add(forwardArrow);

    const labelString = updateHoverLabelString(obj);
    addFlatHoverLabel(mesh, labelString, height);

    // 2D outline
    if (obj.base.basePolygon && obj.base.basePolygon.length > 0) {
        const points = [];    
        const pointGeometry = new THREE.SphereGeometry(0.03);
        const pointMaterial = new THREE.MeshBasicMaterial({ color: 0xCCCCCC });
        obj.base.basePolygon.forEach(polygon => {
            const point = new THREE.Vector3(polygon.x, polygon.y, -height / 2);
            points.push(point)
            
            const pointMesh = new THREE.Mesh(pointGeometry, pointMaterial);
            pointMesh.position.copy(point);
            pointMesh.name = "outlinePoint";
            pointMesh.visible = false;
            mesh.add(pointMesh);
        });

        const outlineGeometry = new THREE.BufferGeometry().setFromPoints(points);
        const outlineMaterial = new THREE.LineBasicMaterial({
            color: 0xCCCCCC,
        })

        const outline = new THREE.LineLoop(outlineGeometry, outlineMaterial);
        outline.name = "2DOutline";
        outline.visible = false;
        mesh.add(outline);
    }
        

    osiMovingObjects.add(mesh);
    osiMovingObjects.userData.meshes.push(mesh);
    
    setPosAndAngle(mesh, obj.base);
    setClickable("movingObject", obj, mesh);
    movingObjectMap.set(obj.id.value, mesh);
}

function initMovingObjs(movingObjects) {
    movingObjects.forEach(obj => {
        initMovingObj(obj);
    });
}

function initLaneBoundaries(laneBoundaries) {
    laneBoundaries.forEach(boundary => {
        const points = [];
        boundary.boundaryLine.forEach(data => {
            points.push(new THREE.Vector3(data.position.x, data.position.y, data.position.z));
            addPoint(points[points.length - 1]);
        });
        
        let width = -1;
        if (boundary.boundaryLine[0].width !== 0) {
            width = boundary.boundaryLine[0].width; // Assume all lines are same width
        }

        const type = boundary.classification.type;
        let color = null;
        let isRoadLine = (type === 3 || type === 4);
        if (boundary.classification.color === 0) {
            if (type === 2) { // INVISIBLE
                color = laneBoundaryColor.get(8);
            } 
            else if (isRoadLine) { // SOLID or DASHED
                color = laneBoundaryColor.get(3); // WHITE
            }
            else if (type === 6) { // ROAD_EDGE
                color = laneBoundaryColor.get(6); // BLUE
            }
            else { // ALL ELSE
                color = laneBoundaryColor.get(9); // ORANGE
            }
        } 
        else {
            color = laneBoundaryColor.get(boundary.classification.color);
        }
        
        const material = new THREE.MeshStandardMaterial({
            color: color,
            side: THREE.DoubleSide,
            depthTest: true
        });

        if (isRoadLine) {
            material.polygonOffset = true;
            material.polygonOffsetFactor = -1; // Negative pushes the geometry toward the camera in depth calculations
            material.polygonOffsetUnits = -4; // Helps resolve fine-grained precision overlapping

            for (let i = 0; i < points.length - 1; i += 2) {
                const segmentGeometry = buildStripGeometry([points[i], points[i + 1]], width);
                const segmentMaterial = material.clone();
                const segment = new THREE.Mesh(segmentGeometry, segmentMaterial);
                segment.renderOrder = 1; // Default for normal objects is 0

                const boundaryLineIndex = i;
                segment.userData.boundaryLineIndex = boundaryLineIndex;

                osiRoadMarkBoundaries.add(segment);
                osiRoadMarkBoundaries.userData.meshes.push(segment);
                setClickable("laneBoundary", boundary, segment);
            }
        }
        else {
            const geometry = buildStripGeometry(points, width);
            const strip = new THREE.Mesh(geometry, material);
            osiBoundaries.add(strip);
            osiBoundaries.userData.meshes.push(strip);
            setClickable("laneBoundary", boundary, strip);
        }
    });
}

function initLaneSurfaces(lanes, laneBoundaries) {
    const boundariesById = new Map();
    laneBoundaries.forEach(boundary => {
        const id = boundary.id?.value;
        if (id !== undefined && id !== null) {
            boundariesById.set(String(id), boundary);
        }
    });

    lanes.forEach(lane => {
        const classification = lane.classification;
        const leftIds = classification.leftLaneBoundaryId ?? [];
        const rightIds = classification.rightLaneBoundaryId ?? [];
        if (leftIds.length === 0 || leftIds.length !== rightIds.length) return;

        for (let i = 0; i < leftIds.length; i++) {
            const leftId = leftIds[i]?.value;
            const rightId = rightIds[i]?.value;
            if (leftId === undefined || rightId === undefined) continue;

            const leftBoundary = boundariesById.get(String(leftId));
            const rightBoundary = boundariesById.get(String(rightId));
            if (leftBoundary && rightBoundary) {
                addRoadSurface(leftBoundary, rightBoundary);
            }
        }
    });
}

function addRoadSurface(firstBoundary, secondBoundary) {
    const geometry = buildRoadSurfaceGeometry(firstBoundary, secondBoundary);
    if (!geometry) return;

    const surface = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
            color: 0x333333,
            roughness: 1,
            side: THREE.DoubleSide
        })
    );
    surface.name = "roadSurface";
    osiBoundaries.add(surface);
    osiBoundaries.userData.meshes.push(surface);
}

function buildRoadSurfaceGeometry(firstBoundary, secondBoundary) {
    const firstLine = firstBoundary.boundaryLine.map(data =>
        new THREE.Vector3(data.position.x, data.position.y, data.position.z)
    );
    const secondLine = secondBoundary.boundaryLine.map(data =>
        new THREE.Vector3(data.position.x, data.position.y, data.position.z)
    );
    if (firstLine.length < 2 || secondLine.length < 2) return null;

    const contour = firstLine.concat(secondLine.reverse());
    const faces = THREE.ShapeUtils.triangulateShape(
        contour.map(point => new THREE.Vector2(point.x, point.y)),
        []
    );
    if (faces.length === 0) return null;

    const positions = [];
    contour.forEach(point => {
        positions.push(point.x, point.y, point.z - 0.02);
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(faces.flat());
    geometry.computeVertexNormals();
    return geometry;
}

function initLanes(lanes) {
    lanes.forEach(lane => {
        const points = [];
        lane.classification.centerline.forEach(data => {
            points.push(new THREE.Vector3(data.x, data.y, data.z));
            addPoint(points[points.length - 1]);
        });
        const geometry = buildStripGeometry(points, -1);
        const material = new THREE.MeshStandardMaterial({
            color: 0xCC0000,
            side: THREE.DoubleSide
        });

        const strip = new THREE.Mesh(geometry, material);
        setClickable("lane", lane, strip);
        // We want to be able to toggle any boundary that isn't solid or dashed line
        osiBoundaries.add(strip);
        osiBoundaries.userData.meshes.push(strip);
    });
}

function initStationaryObjects(stationaryObjects) {
    stationaryObjects.forEach(sObj => {
        if (sObj.base.basePolygon.length != 0) {
            // Break out the 2D points
            const points = [];
            sObj.base.basePolygon.forEach(vertex => {
                points.push(new THREE.Vector3(vertex.x, vertex.y, vertex.z));
            });
            // Create a polygon and make it a geometry which extrudes with the height
            const shape = new THREE.Shape(points);
            const height = sObj.base.dimension.height;
            const geometry = new THREE.ExtrudeGeometry(shape, {
                depth: height,
                bevelEnabled: false
            });

            const material = new THREE.MeshStandardMaterial({color: 0xAAAAAA})
            
            // Create the mesh and shift the reference point down to center
            const mesh = new THREE.Mesh(geometry, material);
            
            addEdges(mesh);
            // Create a parent empty object and send that object to the target position
            // This is so we could rotate the object around its own axis 
            const container = new THREE.Object3D();
            container.add(mesh);
            osiStationaryObjects.add(container);
            osiStationaryObjects.userData.meshes.push(mesh);

            setPosAndAngle(mesh, sObj.base, -height / 2);
            setClickable("stationaryObject", sObj, mesh)
        } 
        else { // Its just a box with a position and rotation?
            const width = sObj.base.dimension.width;
            const height = sObj.base.dimension.height;
            const length = sObj.base.dimension.length;
            const boxGeometry = new THREE.BoxGeometry(length, width, height);
            const boxMaterial = new THREE.MeshStandardMaterial({
                color: 0xAAAAAA,
                wireframe: false,
                transparent: true,
                opacity: 0.9
            });
            const box = new THREE.Mesh(boxGeometry, boxMaterial);
            box.position.z = -height / 2;
            
            addEdges(box);

            osiStationaryObjects.add(box);
            osiStationaryObjects.userData.meshes.push(box);
            
            setPosAndAngle(box, sObj.base);
            setClickable("stationaryObject", sObj, box)
        }

    });
}

function initTrafficLights(trafficLights) {
    trafficLights.forEach(trafficLight => {
        const height = trafficLight.base.dimension.height;
        const width = trafficLight.base.dimension.width;
        const shape = new THREE.Shape();
        shape.absellipse(0, 0, height * 0.5, width * 0.5, 0, Math.PI * 2, false, 0);
        const geometry = new THREE.ExtrudeGeometry(shape, {
            depth: 0.02,
            bevelEnabled: false
        });
        geometry.rotateY(-Math.PI / 2);

        const groups = geometry.groups;

        const capGroup = groups[0];
        const sideGroup = groups[1];

        const halfCap = capGroup.count / 2;

        geometry.clearGroups();

        geometry.addGroup(
            capGroup.start,
            halfCap,
            0
        );

        geometry.addGroup(
            capGroup.start + halfCap,
            halfCap,
            1
        );

        geometry.addGroup(
            sideGroup.start,
            sideGroup.count,
            2
        );

        let color = stylingColors.basicBlack;
        if (trafficLight.classification.mode > 2) {
            color = trafficLightColor.get(trafficLight.classification.color);
        }

        const materials = [
            new THREE.MeshStandardMaterial({color: color}),
            new THREE.MeshStandardMaterial({color: stylingColors.pitchBlack}),
            new THREE.MeshStandardMaterial({color: stylingColors.pitchBlack}),
        ];

        const mesh = new THREE.Mesh(geometry, materials);
        mesh.geometry.computeBoundingSphere();

        setPosAndAngle(mesh, trafficLight.base);
        setClickable("trafficLight", trafficLight, mesh);

        osiTrafficLights.add(mesh);

        trafficLightMap.set(trafficLight.id.value, mesh);
    });
}

function initTrafficSigns(trafficSigns) {
    trafficSigns.forEach(trafficSign => {
        let geometry = null;
        const tsShape = trafficSignShape.get(trafficSign.mainSign.classification.type);
        
        if (tsShape === undefined) return;

        const height = trafficSign.mainSign.base.dimension.height;
        const width = trafficSign.mainSign.base.dimension.width;

        if (tsShape === signShape.ELLIPSE) {
            const shape = new THREE.Shape();
            shape.absellipse(0, 0, height * 0.5, width * 0.5, 0, Math.PI * 2, false, 0);
            geometry = new THREE.ExtrudeGeometry(shape, {
                depth: 0.02,
                bevelEnabled: false
            });
        }
        else if (tsShape === signShape.RECTANGLE) {
            const bottom_left = new THREE.Vector2(-width / 2, -height / 2);
            const bottom_right = new THREE.Vector2(width / 2, -height / 2);
            const top_right = new THREE.Vector2(width / 2, height / 2);
            const top_left = new THREE.Vector2(-width / 2, height / 2);
            geometry = drawGeometryFromPoints([bottom_left, bottom_right, top_right, top_left]);
            geometry.rotateZ(-Math.PI / 2);
        }
        else if (tsShape === signShape.RECTANGLE_45) {
            // width/height after box rotated 45 degrees
            const localW = width / Math.sqrt(2);
            const localH = height / Math.sqrt(2);
            const bottom_left = new THREE.Vector2(-localW / 2, -localH / 2);
            const bottom_right = new THREE.Vector2(localW / 2, -localH / 2);
            const top_right = new THREE.Vector2(localW / 2, localH / 2);
            const top_left = new THREE.Vector2(-localW / 2, localH / 2);
            geometry = drawGeometryFromPoints([bottom_left, bottom_right, top_right, top_left]);
            geometry.rotateZ(-Math.PI / 4);
        }
        else if (tsShape === signShape.OCTAGON) {
            const shape = new THREE.Shape();
            const rx = width / 2;
            const ry = height / 2;
            const sides = 8;
            
            // Offset by 22.5 degrees (PI/8) to ensure flat top/bottom
            const offset = Math.PI / 8; 

            const points = [];
            for (let i = 0; i < sides; i++) {
                const theta = (i / sides) * Math.PI * 2 + offset;
                const point = new THREE.Vector2(rx * Math.cos(theta), ry * Math.sin(theta));
                points.push(point);
            }
            geometry = drawGeometryFromPoints(points);
        }
        else if (tsShape === signShape.TRIANGLE || tsShape === signShape.TRIANGLE_INV) {
            const shape = new THREE.Shape();

            const halfW = width / 2;
            const halfH = height / 2;
            const bottom_left = new THREE.Vector2(-halfW, -halfH);
            const bottom_right = new THREE.Vector2(halfW, -halfH);
            const top_middle = new THREE.Vector2(0, halfH);
            geometry = drawGeometryFromPoints([bottom_left, top_middle, bottom_right]);

            let zRotation = -Math.PI / 2;
            if (tsShape === signShape.TRIANGLE_INV) {
                zRotation -= Math.PI;
            }

            geometry.rotateZ(zRotation);
        }
        else { // UNKNOWN, or an X, just make a box
            const shape =  new THREE.Shape();
            const bottom_left = new THREE.Vector2(-width / 2, -height / 2);
            const bottom_right = new THREE.Vector2(width / 2, -height / 2);
            const top_right = new THREE.Vector2(width / 2, height / 2);
            const top_left = new THREE.Vector2(-width / 2, height / 2);
            geometry = drawGeometryFromPoints([bottom_left, bottom_right, top_right, top_left]);
            geometry.rotateZ(-Math.PI / 2);
        }
        
        geometry.rotateY(-Math.PI / 2);
        const material = new THREE.MeshStandardMaterial({ color: stylingColors.basicGray });

        const mesh = new THREE.Mesh(geometry, material);
        mesh.geometry.computeBoundingSphere();

        const arrowLength = 0.1;
        const arrowOrigin = new THREE.Vector3(arrowLength / 2, 0, 0);
        const forwardArrow = buildHelperArrow(arrowOrigin, 0.05, 0.025, arrowLength, 0x00EE00)
        mesh.add(forwardArrow);

        setPosAndAngle(mesh, trafficSign.mainSign.base);
        setClickable("trafficSign", trafficSign, mesh);

        osiTrafficSigns.add(mesh);
        osiTrafficSigns.userData.meshes.push(mesh);
    });
}

function updateTrafficLight(tl) {
   const mesh = trafficLightMap.get(tl.id.value);
   if (mesh) {
    let color = stylingColors.basicBlack;
    if (tl.classification.mode > 2) {
        color = trafficLightColor.get(tl.classification.color);
    }

    mesh.material[0].color.set(color);
    mesh.material.forEach(mat => {
        mat.wireframe = options.wireframe;
    });

   }
}

function removeObj(id, mesh) {
    const label = mesh.getObjectByName('hoverLabel2D');
    if (label && label.element) {
        if (label.element.parentNode) {
            label.element.parentNode.removeChild(label.element);
        }
        label.element = null;
    }
    movingObjectMap.delete(id);
    osiMovingObjects.remove(mesh);
    const index = clickableMeshes.indexOf(mesh);
    if (index !== -1) clickableMeshes.splice(index, 1);
}

function updateMovingObj(obj) {
    // If not initiated, initiate it
    if (!movingObjectMap.has(obj.id.value)) {
        initMovingObj(obj);
    }

    // Get the mesh from the map
    const mesh = movingObjectMap.get(obj.id.value);

    if (!mesh) return;

    // Update the info connected to the mesh and set the new positions
    mesh.userData.osiObj = obj;
    setPosAndAngle(mesh, mesh.userData.osiObj.base);

    // Update label
    const labelObj = mesh.getObjectByName("hoverLabel2D");
    if (labelObj && labelObj.element && labelObj.element.firstElementChild) {
        const txtEl = labelObj.element.firstElementChild
        txtEl.textContent = updateHoverLabelString(obj);
    }
}

function addEdges(mesh, color = 0x000000) {
    const edges = new THREE.EdgesGeometry(mesh.geometry);
    const line = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: color, transparent: true })
    );
    line.name = "boxEdges";
    mesh.add(line);
}

function addPoint(point, color = 0xAAAAAA, size = 0.10) {
    const geometry = new THREE.SphereGeometry(size);
    const material = new THREE.MeshBasicMaterial({color: color});
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(point);
    osiPoints.add(mesh);
    setClickable("point", null, mesh);
    const pointStr = `(${point.x.toFixed(2)}, ${point.y.toFixed(2)}, ${point.z.toFixed(2)})`;
    addFlatHoverLabel(mesh, pointStr, size);

    updateSceneLimits(point);
}

function updateSceneLimits(point) {
    if (point.x < sceneLimits.minX) sceneLimits.minX = point.x;
    if (point.x > sceneLimits.maxX) sceneLimits.maxX = point.x;
    if (point.y < sceneLimits.minY) sceneLimits.minY = point.y;
    if (point.y > sceneLimits.maxY) sceneLimits.maxY = point.y;
    if (point.z < sceneLimits.minZ) sceneLimits.minZ = point.z;
}

function refPoint(size) {
    if (size > 0.2) size = 0.2;
    const sphereGeometry = new THREE.SphereGeometry(size);
    const sphereMaterial = new THREE.MeshBasicMaterial({
        color: 0xDDDDDD,
        transparent: true,
        depthTest: false
    });
    const sphereMesh = new THREE.Mesh(sphereGeometry, sphereMaterial);
    sphereMesh.name = "refPoint";
    return sphereMesh;
}

function buildDashedStripGeometry(
    points,
    width,
    zOffset = 0.0
) {
    if (width == -1) {
        width = 0.1
    }
    const positions = [];

    const half = width * 0.5;

    for (let i = 0; i < points.length - 1; i += 2) {
        const p0 = points[i].clone();
        const p1 = points[i + 1].clone();

        const segmentLength = p0.distanceTo(p1);
        const dir = new THREE.Vector3().subVectors(p1, p0).normalize();
        const normal = new THREE.Vector3(-dir.y, dir.x, 0);

        const a = p0.clone().addScaledVector(dir, 0);
        const b = p0.clone().addScaledVector(dir, segmentLength);

        a.z += zOffset;
        b.z += zOffset;

        const l0 = a.clone().addScaledVector(normal, half);
        const r0 = a.clone().addScaledVector(normal, -half);
        const l1 = b.clone().addScaledVector(normal, half);
        const r1 = b.clone().addScaledVector(normal, -half);

        positions.push(
            l0.x, l0.y, l0.z,
            r0.x, r0.y, r0.z,
            l1.x, l1.y, l1.z,

            r0.x, r0.y, r0.z,
            r1.x, r1.y, r1.z,
            l1.x, l1.y, l1.z
        );
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3)
    );
    geometry.computeVertexNormals();

    return geometry;
}

function buildStripGeometry(points, width, zOffset = 0.0) {
    if (width == -1) {
        width = 0.1
    }
    const positions = [];
    const half = width * 0.5;

    for (let i = 0; i < points.length - 1; i++) {
        const p0 = points[i].clone();
        const p1 = points[i + 1].clone();

        p0.z += zOffset;
        p1.z += zOffset;

        // Direction along segment
        const dir = new THREE.Vector3().subVectors(p1, p0).normalize();

        // Perpendicular in XY plane (z-up)
        const normal = new THREE.Vector3(-dir.y, dir.x, 0);

        const l0 = p0.clone().addScaledVector(normal, half);
        const r0 = p0.clone().addScaledVector(normal, -half);
        const l1 = p1.clone().addScaledVector(normal, half);
        const r1 = p1.clone().addScaledVector(normal, -half);

        positions.push(
            l0.x, l0.y, l0.z,
            r0.x, r0.y, r0.z,
            l1.x, l1.y, l1.z,

            r0.x, r0.y, r0.z,
            r1.x, r1.y, r1.z,
            l1.x, l1.y, l1.z,
        )
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3)
    );
    geometry.computeVertexNormals();

    return geometry;
}

function buildHelperArrow(position, headLength, headWidth, totalLength, color = 0x00EE00) {
    const dir = new THREE.Vector3(1, 0, 0);
    dir.normalize();
    return new THREE.ArrowHelper(dir, position, totalLength, color, headLength, headWidth);
}

function drawGeometryFromPoints(points, depth = 0.02) {
    const shape = new THREE.Shape();
    for (let i = 0; i < points.length; i++) {
        if (i === 0) {
            shape.moveTo(points[i].x, points[i].y);
        } 
        else {
            shape.lineTo(points[i].x, points[i].y);
        }
    }
    shape.closePath();

    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: depth,
        bevelEnabled: false
    });

    return geometry;
}

function updateHoverLabelString(obj) {
    return `ID: ${obj.id.value}
    Pos: (${obj.base.position.x.toFixed(2)}, ${obj.base.position.y.toFixed(2)}, ${obj.base.position.z.toFixed(2)})
    Ori: (${obj.base.orientation.yaw.toFixed(2)}, ${obj.base.orientation.pitch.toFixed(2)}, ${obj.base.orientation.roll.toFixed(2)}) rad
    Vel: (${obj.base.velocity.x.toFixed(2)}, ${obj.base.velocity.y.toFixed(2)}, ${obj.base.velocity.z.toFixed(2)}) m/s`;
}

function addFlatHoverLabel(mesh, textStr, height) { 
    // 1. Create the OUTER WRAPPER (This is what Three.js will control and translate)
    const wrapper = document.createElement('div');
    wrapper.className = 'label-wrapper';
    
    // 2. Create the INNER TEXT BLOCK (This belongs entirely to you — Three.js won't touch its styles)
    const textElement = document.createElement('div'); 
    textElement.className = 'vehicle-hover-label'; 
    textElement.textContent = textStr; 
     
    // Style the actual text block
    textElement.style.color = '#eefe0c'; 
    textElement.style.fontFamily = 'sans-serif'; 
    textElement.style.fontSize = '11px'; 
    textElement.style.fontWeight = '550'; 
    textElement.style.userSelect = 'none'; 
    textElement.style.whiteSpace = 'pre-line'; 
    textElement.style.textShadow = '1px 1px 2px rgba(0,0,0,0.8)';  

    textElement.style.transform = 'translate(0%, -75%)'; 
    textElement.style.paddingBottom = '1px'; 
    
    // Setup smooth sizing/opacity transitions for the distance scaling
    textElement.style.transformOrigin = 'bottom center'; 

    // 3. Assemble the hierarchy
    wrapper.appendChild(textElement);

    // 4. Wrap the OUTER wrapper into Three.js
    const labelObject = new CSS2DObject(wrapper); 
     
    // Position it at the roof line of the car bounding box
    labelObject.position.set(0, 0, (height / 2)); 
    labelObject.name = 'hoverLabel2D'; 
    labelObject.visible = options.infoLabel;
     
    mesh.add(labelObject); 
}

export function getOsiTimeInSeconds(timestamp) {
    // Fallback checks in case a frame is missing a timestamp sub-object
    if (!timestamp) return 0;
    
    const seconds = timestamp.seconds || 0;
    const nanos = timestamp.nanos || 0;
    
    // Convert nanos to fractional seconds and add to whole seconds
    return seconds + (nanos / 1000000000);
}

export function createGroundPlane() {
    if (![sceneLimits.minX, sceneLimits.maxX, sceneLimits.minY, sceneLimits.maxY, sceneLimits.minZ].every(Number.isFinite)) return;

    const width = sceneLimits.maxX - sceneLimits.minX + 5;
    const height = sceneLimits.maxY - sceneLimits.minY + 5;
    const centerX = (sceneLimits.minX + sceneLimits.maxX) / 2;
    const centerY = (sceneLimits.minY + sceneLimits.maxY) / 2;

    const geometry = new THREE.PlaneGeometry(width, height);
    
    // Create a 1x1 canvas texture for the grid line
    const loader = new THREE.TextureLoader();
    // Using a data URI for a simple grid pattern so you don't need an external image file
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, canvas.width, canvas.height);
    
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    // This repeats the texture every 1 meter, 
    texture.repeat.set(width, height);

    const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.2,
        color: stylingColors.groundPlane,
        depthWrite: false,
        side: THREE.DoubleSide
    });

    const plane = new THREE.Mesh(geometry, material);
    plane.position.set(centerX, centerY, sceneLimits.minZ - 0.1); // Slightly below lowest z

    return plane;
}
